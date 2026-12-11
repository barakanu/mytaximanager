/**
 * The role a connection string connects as.
 *
 * Both provisioners need the same three facts out of a URL, with the same
 * refusals when it is missing, unparseable or names no role — the app role's
 * provisioner used to carry its own copy.
 */
export interface RoleTarget {
  readonly user: string;
  readonly password: string;
  readonly database: string;
}

export function parseRoleUrl(label: string, value: string | undefined): RoleTarget {
  if (!value) throw new Error(`${label} is not set. Copy .env.example to .env and fill it in.`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid connection string.`);
  }
  const user = decodeURIComponent(url.username);
  if (!user) throw new Error(`${label} names no role.`);
  return {
    user,
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
  };
}
