#!/usr/bin/env bash
#
# What the books hold and what guards them, one line each, in a fixed order.
#
#   docker/database-snapshot.sh [-- COMPOSE OPTIONS...] > snapshot.txt
#
# Taken before and after anything that rewrites the cluster — a restore, a
# move to another PostgreSQL major (docs/postgres-major-upgrade.md) — and
# compared with `diff`: two snapshots of the same books are the same text.
# It asks the running `db` service, as the schema's owner, and writes nothing.
# Everything after `--` is handed to `docker compose`, the way
# docker/restore.sh takes it. It reads any release's database, so it can be
# copied beside a stack that does not have it yet.
#
# Nothing readable leaves the database: a table is its row count and one
# digest of its rows, never a row.
#
#   rows        a table's row count
#   digest      one digest of every row of a table, as text, in a fixed order
#   column      a column's type, whether it may be null, a digest of its default
#   constraint  a constraint and a digest of its definition
#   index       an index and a digest of its definition
#   trigger     a trigger, whether it fires, and the function and arguments it calls
#   function    a function of the schema's own and a digest of its source
#   enum        an enum's values, in order
#   extension   an extension, by name
#   owner       who owns a table
#   grant       what the application and backup roles may do to a table
#   role        the three roles, and what each may do to the cluster
#
# `rows` is what a release with new migrations leaves equal (but for the
# migrations' own table). Everything else is equal as well when the two
# snapshots are of the same schema.
#
# Two things are left out because two majors say them differently about the
# same schema: a NOT NULL is a column's `notnull` here, not a constraint
# (PostgreSQL 18 files it as one), and a definition is digested without its
# parentheses (a restored CHECK is the same condition, grouped again). An
# extension is its name alone, and its functions are not listed: a major
# brings its own version of each.

set -euo pipefail

compose_args=()
while [[ $# -gt 0 ]]; do
  case $1 in
    --)
      shift
      compose_args=("$@")
      break
      ;;
    *)
      sed -n '3,14p' "$0" | sed 's/^# \{0,1\}//' >&2
      exit 64
      ;;
  esac
done

docker compose ${compose_args[@]+"${compose_args[@]}"} exec -T db \
  psql -X -q -v ON_ERROR_STOP=1 -U mtm -d mytaximanager <<'SQL'
\pset tuples_only on
\pset format unaligned

SELECT 'rows ' || c.relname || ' ' || (xpath('/row/n/text()', query_to_xml(format(
         'SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
 ORDER BY c.relname;

SELECT 'digest ' || c.relname || ' ' || (xpath('/row/s/text()', query_to_xml(format(
         'SELECT md5(coalesce(string_agg(t::text, E''\n'' ORDER BY t::text), '''')) AS s FROM %I.%I t',
         n.nspname, c.relname), false, true, '')))[1]::text
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
 ORDER BY c.relname;

SELECT 'column ' || c.relname || ' ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
       || ' notnull=' || a.attnotnull
       || ' default=' || coalesce(md5(pg_get_expr(d.adbin, d.adrelid)), '-')
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY 1;

SELECT 'constraint ' || c.relname || ' ' || k.conname || ' ' || k.contype::text || ' '
       || md5(regexp_replace(pg_get_constraintdef(k.oid), '[()]', '', 'g'))
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND k.contype::text <> 'n'
 ORDER BY 1;

SELECT 'index ' || indexname || ' ' || md5(regexp_replace(indexdef, '[()]', '', 'g'))
  FROM pg_indexes
 WHERE schemaname = 'public'
 ORDER BY 1;

SELECT 'trigger ' || c.relname || ' ' || t.tgname || ' fires=' || t.tgenabled::text
       || ' type=' || t.tgtype || ' ' || p.proname || '(' || md5(t.tgargs) || ')'
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid
 WHERE n.nspname = 'public' AND NOT t.tgisinternal
 ORDER BY 1;

SELECT 'function ' || p.proname || ' ' || md5(pg_get_functiondef(p.oid))
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.prokind = 'f'
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
 ORDER BY 1;

SELECT 'enum ' || t.typname || ' ' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
  FROM pg_type t
  JOIN pg_enum e ON e.enumtypid = t.oid
  JOIN pg_namespace n ON n.oid = t.typnamespace
 WHERE n.nspname = 'public'
 GROUP BY t.typname
 ORDER BY 1;

SELECT 'extension ' || extname FROM pg_extension ORDER BY 1;

SELECT 'owner ' || c.relname || ' ' || pg_get_userbyid(c.relowner)
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
 ORDER BY 1;

SELECT 'grant ' || grantee || ' ' || table_name || ' '
       || string_agg(privilege_type, ',' ORDER BY privilege_type)
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND grantee IN ('mtm_app', 'mtm_backup')
 GROUP BY grantee, table_name
 ORDER BY 1;

SELECT 'role ' || rolname || ' superuser=' || rolsuper || ' createdb=' || rolcreatedb
       || ' createrole=' || rolcreaterole || ' bypassrls=' || rolbypassrls || ' login=' || rolcanlogin
  FROM pg_roles
 WHERE rolname IN ('mtm', 'mtm_app', 'mtm_backup')
 ORDER BY 1;
SQL
