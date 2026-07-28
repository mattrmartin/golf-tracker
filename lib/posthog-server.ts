import { PostHog } from "posthog-node";

let posthogClient: PostHog | null = null;

/**
 * Returns a shared PostHog server-side client, or null when env vars are absent
 * (so a missing config never breaks the build or boot). In development, logs a
 * loud error so the omission is caught early.
 *
 * Next.js route handlers are short-lived; always call `await posthog.flush()`
 * before returning from any handler that captures events.
 */
export function getPostHogClient(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;

  if (!token || !host) {
    if (process.env.NODE_ENV === "development") {
      console.error(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return null;
  }

  if (!posthogClient) {
    posthogClient = new PostHog(token, {
      host,
      flushAt: 1,
      flushInterval: 0,
    });
  }

  return posthogClient;
}
