import { safeRedirectPath } from "../auth/redirect";

const DEFAULT_GITHUB_REDIRECT_PATH = "/developer/github";

export function safeGitHubRedirectPath(value: unknown) {
  return safeRedirectPath(value, DEFAULT_GITHUB_REDIRECT_PATH);
}
