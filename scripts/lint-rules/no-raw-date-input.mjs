/**
 * A date is typed into `DateField` and nowhere else.
 *
 * Thirty-six of the thirty-seven date inputs in the application were raw
 * `<input type="date">`s: none set `lang`, so a French session saw the
 * browser's US order, and each spelt its own `max` — the fleet's today, the
 * invariant that nothing is recorded ahead of the fleet's calendar — or forgot
 * to. `DateField` sets both from the locale and the fleet; this rule makes a
 * raw date input a lint error, so the next form written cannot go round it.
 *
 * Reported: a JSX element whose `type` attribute is the literal `"date"`,
 * anywhere but inside `date-field.tsx` itself.
 */
export default {
  meta: {
    type: "problem",
    docs: {
      description: "A date input goes through DateField, which bounds it to the fleet's calendar.",
    },
    schema: [],
    messages: {
      raw: "Use <DateField today={…}> from @/components/ui/date-field: it sets lang from the locale and max from the fleet's today.",
    },
  },
  create(context) {
    if (context.filename.endsWith("date-field.tsx")) return {};
    return {
      JSXAttribute(node) {
        if (node.name?.name !== "type") return;
        const value = node.value;
        const literal =
          value?.type === "Literal"
            ? value.value
            : value?.type === "JSXExpressionContainer" && value.expression.type === "Literal"
              ? value.expression.value
              : null;
        if (literal !== "date") return;
        context.report({ node, messageId: "raw" });
      },
    };
  },
};
