/** Fixed topic vocabulary: the scorer tags each video from this set, feedback adjusts weights per topic. */
export const TOPICS = [
  "llm",
  "ai-research",
  "ai-tools",
  "ai-safety",
  "ml-fundamentals",
  "programming",
  "systems",
  "web-dev",
  "security",
  "hardware",
  "devops-cloud",
  "career-industry",
  "other",
] as const;
export type Topic = (typeof TOPICS)[number];
