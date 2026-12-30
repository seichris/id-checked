# Test a pull request on staging

Use a repository where the GitHub App is installed. Confirm the site shows **Test server** before signing in.

1. Link your GitHub account to a UAE PASS staging account at level SOP3. Leave optional details unchecked to avoid sharing them.
2. Open a pull request from that GitHub account with a new commit.
3. Open **Checks** on the pull request and inspect the ID checked result for the latest commit.

For a single verified test author, the result should be **neutral** and say `Test only, no ID was checked: @username`. A green identity check on staging is a bug, even if the other checks pass.
