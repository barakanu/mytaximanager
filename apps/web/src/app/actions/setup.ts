"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { type FormState } from "@/lib/form-action";
import { isFormAnswer, userForAction } from "@/lib/session";
import { SETUP_DISMISS_COOKIE } from "@/lib/setup-cookie";

/** Hides the getting-started entry on the settings hub for this browser. */
export async function dismissSetup(_previous: FormState, _formData: FormData): Promise<FormState> {
  const user = await userForAction();
  if (isFormAnswer(user)) return user;
  const jar = await cookies();
  jar.set(SETUP_DISMISS_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  redirect("/settings");
}
