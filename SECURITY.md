# Security

Please report vulnerabilities privately.

## Supported versions

During 0.x only the latest release gets fixes. A fix ships as a patch on top of the latest minor;
older 0.x lines are not patched, so upgrade to the latest release to get it. From 1.0 on, the latest
minor of the current major gets fixes, and the previous major gets security fixes for six months
after the next one is released.

| Version | Security fixes |
|---|---|
| Latest 0.x release | Yes |
| Older 0.x releases | No |

## Reporting

Use GitHub's private vulnerability reporting for this repository:
<https://github.com/tplowner/tplpkg/security/advisories/new>. It opens a draft advisory that only the
maintainer can see.

If that page says reporting is not enabled, open a regular issue whose entire body is "security
report, need a private channel", with no details, and the maintainer will reply with one.

Include the package and version, what an attacker needs, and what they get. There is no bounty. You
get a reply, a fix released as a patch with a changelog entry that credits you unless you ask
otherwise, and the details published once consumers have had the fix for a day.

## How a report is handled

1. **Acknowledged** within 3 working days, in the draft advisory.
2. **Triaged**: in scope or not, severity (CVSS), affected versions. You hear the outcome and the
   reasoning either way.
3. **Fixed in private**, in a temporary private fork attached to the advisory, with a test
   that fails before the fix. You are invited to review it.
4. **Released** as a patch with a changeset that describes the impact. A CVE is requested through
   the GitHub advisory when the severity warrants one.
5. **Published**: the advisory goes public once consumers have had the fixed release for a day,
   crediting you unless you ask otherwise.

The aim is a released fix within 30 days of the report for high and critical issues. If that cannot
be met, you hear why and when.

## What counts

<!-- List what this package protects, one line each: what an attacker must not be able to do. -->

- The published artefacts: a tarball on npm that does not match the tagged source, or a way to make
  the release workflow publish something else.

## What does not count

- Configuration the app chose. The defaults are the package's responsibility; overrides are the
  app's.
- Advisories in the dev toolchain that never ship in a published `dist/`.

## Versioning policy

Weakening a default or removing a check is a major change from 1.0 and a minor change with a
"Behaviour change" note during 0.x. Fixes are patches. During 0.x, pin exact versions.
