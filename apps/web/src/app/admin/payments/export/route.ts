import { NextResponse } from "next/server";
import { isPlatformOperator, platformPaymentsCsv } from "@mtm/services";
import { apiError, authenticate } from "@/lib/api-response";

/**
 * Every payment the platform received or was told of, as a file for the
 * operator's own books. A page that does not exist for anyone else.
 */
export async function GET(): Promise<Response> {
  const user = await authenticate();
  if (user instanceof NextResponse) return user;
  if (!(await isPlatformOperator(user.id))) return apiError(404, "NOT_FOUND", "errors.NOT_FOUND");
  const csv = await platformPaymentsCsv(user.id);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="payments-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
