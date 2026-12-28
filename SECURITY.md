# Security policy

CyberLab Forensics Workbench analyzes untrusted files, so its own safety properties matter. The guarantees below are enforced by automated tests (`npm test`, `npm run test:e2e`).

## What the application guarantees

- Specimens are read as inert bytes. They are never executed, opened, rendered, or evaluated.
- Analysis is local. The page has no network access (`connect-src 'none'`), and every request is checked by the browser tests.
- File-derived text is shown with `textContent` only. The source contains no `eval`, `Function`, or HTML-insertion APIs.
- Saved cases hold findings only. Specimen bytes are never stored, and specimen-derived text is stored only if you opt in.

## Reporting a vulnerability

Please report problems privately through GitHub's **Security → Report a vulnerability** form on this repository rather than a public issue. Include the browser, the steps to reproduce, and, if a specific file triggers the problem, a description of it (or a harmless synthetic reproduction).

**Do not attach real malware to a report or a pull request.** The repository intentionally contains no malware or executable specimens, and a test fails if a PE, ELF, or Mach-O binary is committed. Use synthetic fixtures such as those in `cyberlab-forensics/tests/helpers.js`.

Examples of in-scope issues: script execution or HTML injection from a crafted file name or file content, any request that leaves the page, specimen text persisted when the user chose not to save it, and parser crashes or hangs on malformed files.

## Scope note

CyberLab is an educational static-analysis tool. It is not an antivirus, a sandbox, or a verdict engine, and it should not be the only basis for a security decision.
