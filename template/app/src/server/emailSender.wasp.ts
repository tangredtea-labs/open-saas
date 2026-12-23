import { type EmailSender } from "@wasp/spec";

// Only the public sender address belongs in the build. Wasp reads SMTP
// credentials at runtime; local development must not send real mail.
export const emailSender: EmailSender = {
  provider: process.env.NODE_ENV === "production" ? "SMTP" : "Dummy",
  defaultFrom: {
    name: "Open SaaS App",
    email: process.env.APP_EMAIL_FROM || "me@example.com",
  },
};
