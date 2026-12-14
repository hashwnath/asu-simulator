# Security policy

ASU Simulator is a static website: it has no server, no accounts and no runtime calls to outside services. The most likely security issues are in its dependencies, its build and deploy workflows, or the service worker.

## Supported versions

Only the latest version on the `main` branch, which is what https://hashwnath.github.io/asu-simulator/ serves, gets security fixes.

## Reporting a vulnerability

Please don't open a public issue for a security problem.

Report it privately through GitHub instead: open the repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it and what an attacker could do with it.

You can expect a first reply within a week. Once a fix is out, you'll be credited in the advisory unless you'd rather not be.
