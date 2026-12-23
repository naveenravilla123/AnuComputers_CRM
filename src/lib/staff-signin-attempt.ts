import { createHash } from "node:crypto";

export const staffAttemptKey = (email: string) =>
  "auth.attempt." + createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
