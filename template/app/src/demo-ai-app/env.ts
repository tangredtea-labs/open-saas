import * as z from "zod";

export const demoAiAppEnvSchema = z.object({
  OPENAI_MODEL: z.string().trim().min(1).default("gpt-6-luna"),
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),
});
