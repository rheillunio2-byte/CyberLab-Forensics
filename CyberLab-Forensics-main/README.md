<div align="center">

# 🔬 CyberLab Forensics Workbench

### Static file forensics in your browser. Nothing uploaded. Nothing executed.

![Version](https://img.shields.io/badge/Version-5.3.0-purple)
![Analysis](https://img.shields.io/badge/Analysis-Static%20only-success)
![Dependencies](https://img.shields.io/badge/Dependencies-none-blue)
![Backend](https://img.shields.io/badge/Backend-none-orange)
![License](https://img.shields.io/badge/License-MIT-green)

<br>

![CyberLab main interface](images/main.png)

</div>

---

## Overview

CyberLab is a client-side digital forensics workbench for the **static** examination of suspicious files. Drop a file in and it is fingerprinted, identified, measured, searched for evidence, assessed by transparent rules, and written up as a case-ready report, all inside your browser tab.

It is built to demonstrate security engineering you can inspect and test:

- **Evidence, not scores.** Every finding shows the exact bytes, offsets and context that triggered it. There is no 0-100 "malware score". The assessment is a rule-based triage whose reasoning is shown, and it never treats entropy, an extension or a single keyword as proof.
- **Honest about its limits.** Static analysis never observes behavior. Behavior hypotheses are labelled *inferred, not observed*, with a confidence level and the rule that produced it.
- **Private by construction.** A strict Content Security Policy forbids all network access, and automated tests try (and fail) to make the page send a request, run `eval`, or execute an injected script.
- **No backend, no dependencies, no build step.** Plain HTML, CSS and JavaScript. It runs from GitHub Pages, any static host, or straight from disk.

> **What it is not:** an antivirus, a sandbox, or a verdict engine. It does not execute, unpack, emulate or look up files. See [Known limitations](#known-limitations).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="images/specimen.png" alt="Specimen file intelligence"><br><b>Specimen dossier</b><br><sub>Fingerprints, extension-versus-signature check, integrity checks, header and footer bytes.</sub></td>
    <td width="50%"><img src="images/assessment.png" alt="Transparent security assessment"><br><b>Transparent assessment</b><br><sub>Tier, reasoning trace, corroborating combinations of evidence, and every indicator with its evidence.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="images/hex-viewer.png" alt="Hex viewer"><br><b>Hex viewer</b><br><sub>Offsets, hex and ASCII; search the whole file; jump from any evidence item to its exact bytes.</sub></td>
    <td width="50%"><img src="images/behavior.png" alt="Behavior observatory"><br><b>Behavior observatory</b><br><sub>Detected facts kept separate from inferences, each inference with a confidence label and its rule.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="images/reports.png" alt="Reports and exports"><br><b>Reports and exports</b><br><sub>PDF, TXT, JSON and CSV, built from one findings model. Analyst notes included.</sub></td>
    <td width="50%"><img src="images/cases.png" alt="Case files"><br><b>Case files</b><br><sub>Local case management with notes and an activity history. Findings only; specimens are never stored.</sub></td>
  </tr>
</table>

*(Screenshots show a built-in inert demo specimen. Regenerate them with `python3 tools/screenshots.py`.)*

## Features

**File intelligence**
- SHA-256, SHA-1 and SHA-512 fingerprints (SHA-256 has a built-in fallback; the others use the Web Crypto API and are reported as unavailable, never guessed, when it is missing).
- Format identification from magic bytes with explicit **confidence levels**, covering 50+ formats; extension-versus-signature comparison across 100+ extensions.
- Structure parsing for **PE, ELF and ZIP** (including Office/APK/JAR package detection, macro projects, encrypted entries and unsafe paths), plus format-specific integrity checks (truncation, missing end markers, sections beyond end of file).
- Shannon entropy per block and overall, shown as a profile chart.
- ASCII and UTF-16LE string extraction with search, filtering and paging; URL and IPv4 extraction with benign look-alikes filtered out.

**Evidence and assessment**
- 55 keyword terms across 8 categories, matched at word boundaries, with up to 8 occurrences per indicator (exact offset, length, encoding, surrounding context).
- Every indicator carries a *why it may matter* and a *benign explanations* note.
- Corroborating-combination rules and a five-tier assessment with the full reasoning trace, reasons for uncertainty, and limitations.

**Workspace**
- Hex viewer with offsets and ASCII, go-to-offset, whole-file search (text, UTF-16 or hex bytes), and keyboard paging. It reads from your original file on demand, so nothing extra is held in memory.
- Indicator explorer with search and severity/strength/category filters; copy evidence for one or all indicators.
- Behavior observatory with confidence and category filters.

**Cases and reporting**
- Local case files (IndexedDB): name, reference ID, notes, saved examinations, activity history, delete controls.
- Professional PDF report (tables, finding cards, entropy chart, page numbers), plus TXT, structured JSON, and three CSV exports.

## Quick start

**Use it online.** After enabling GitHub Pages (see [Deployment](#deployment)) the app is served at `https://<user>.github.io/<repo>/`.

**Run it locally.** There is nothing to install or build.

```bash
git clone https://github.com/rheillunio2-byte/CyberLab-Forensics.git
cd CyberLab-Forensics/cyberlab-forensics

# Option 1: open index.html in a browser (works from file://)
# Option 2: serve it
python3 -m http.server 8000      # then visit http://localhost:8000
```

**Basic workflow**

1. **Analyze**: drop a file (up to 25 MB) or load a built-in demo specimen.
2. **Specimen**: read the dossier. Check *File information*, then *Strings*, *Hex viewer* and *Security assessment*.
3. **Behavior**: review hypotheses and the facts behind each.
4. **Reports**: add analyst notes, export PDF/TXT/JSON/CSV, or **Save to case**.

## Architecture

```mermaid
flowchart LR
  F[File chosen by user] -->|File API, read as inert bytes| E
  subgraph TAB["Browser tab (no network access)"]
    E["analysis.js (engine)"] --> R[Analysis result]
    R --> FM["findings.js (findings model)"]
    FM --> PDF["pdf-export.js"]
    FM --> X[JSON / CSV / TXT]
    FM --> C["cases.js (IndexedDB)"]
    R --> UI["app.js (UI)"]
    C --> UI
  end
  PDF --> D[Downloads on your device]
  X --> D
```

| File | Responsibility |
|---|---|
| `cyberlab-forensics/index.html` | Markup and the Content Security Policy. Only local scripts; no inline code. |
| `cyberlab-forensics/analysis.js` | The engine: fingerprints, identification, entropy, strings, indicators, assessment, behavior hypotheses, PE/ELF/ZIP parsers, hex helpers. Pure functions, runs in Node and the browser. |
| `cyberlab-forensics/findings.js` | The **single source of truth** for everything that leaves the engine: builds the structured findings object, applies the specimen-text redaction option, and produces JSON, CSV and report blocks. |
| `cyberlab-forensics/cases.js` | Case store with an IndexedDB adapter and an in-memory adapter (used by tests). Enforces the privacy rules itself. |
| `cyberlab-forensics/pdf-export.js` | Dependency-free PDF layout engine (A4, standard fonts, real Helvetica metrics, tables, cards, chart, page numbers). |
| `cyberlab-forensics/app.js` | UI layer. All file-derived text is inserted with `textContent`, never as HTML. |
| `cyberlab-forensics/styles.css` | Styling, responsive layout, reduced-motion support. |
| `cyberlab-forensics/tests/` | Unit, source-security and browser test suites. |
| `tools/screenshots.py` | Regenerates the README screenshots from the built-in demo specimen. |

Because the saved case, the JSON export, the CSV exports and the TXT/PDF report are all derived from one findings object, they cannot disagree with each other or with what you saw on screen.

## Analysis methodology

### Fingerprints
SHA-256, SHA-1 and SHA-512 are computed over the whole file. The hashing method is shown next to each value.

### Format identification and confidence
Identification never mixes strong and weak evidence. Every result carries one of these levels:

| Level | Meaning |
|---|---|
| **verified** | Magic bytes matched **and** an internal structure check passed (for example a PE header found at `e_lfanew`, a PNG `IHDR` chunk, a parsed ZIP central directory). |
| **signature** | Magic bytes matched; no deeper validation was possible. |
| **partial** | Only a weak 2-byte marker matched (for example a bare `MZ`). Reported as a partial match, not as a format. |
| **heuristic** | No signature; judged from content (readable text, script extension hint). |
| **unknown** | Nothing recognised. |

Short magic numbers need validation before they count, so a text file that merely begins with `MZ`, `BZh` or `regf` is reported as text, not as an executable, archive or registry hive.

The extension is then compared with the identified format. The comparison reports one of: *consistent*, *mismatch* (high severity when an executable hides under a document, image or text name), *content lacks the expected signature*, *binary under a text extension*, *package type differs*, *no extension*, or *no rule for this extension*.

### Entropy
Shannon entropy is estimated per block (up to 64 blocks) and for the whole file. It is a hint about compression or encryption. It is **never** treated as proof, and high entropy is expected (and not counted) for archives, images, media, fonts and PDFs.

### Strings, URLs and IP addresses
Printable ASCII (including tab) and UTF-16LE strings of 5+ characters are extracted. Keyword matching is case-insensitive and respects word starts (`retrieval(` does not match `eval(`; `transom` does not match `ransom`). URLs are classified (external, IP host, local, namespace, example, onion); schema/namespace and documentation URLs are ignored. IPv4 matches are validated, and private, reserved, documentation and version-like values (`version 1.2.3.4`) are filtered out, with a note saying how many were ignored.

### Indicators and the assessment
Each indicator has a **severity** (low/medium/high) and a **strength**:

- **weak**: contextual clues that are common in benign files (entropy, extensions, URLs, executable structure, low-severity strings).
- **moderate**: medium or high-severity strings or structures. Even these are never proof; **a single keyword is never "strong"**.

Only a **combination of independent evidence types** can raise the assessment above Moderate. A combination needs at least one moderate part (weak + weak is noise) and is *strong* only when every part includes a high-severity indicator.

| Combination | Parts |
|---|---|
| Download and execute pattern | remote-content retrieval + command/interpreter strings |
| Encoded or obfuscated command execution | encode/decode strings + command/interpreter strings |
| Persistence together with execution | startup/scheduling references + executable or command content |
| Process injection API chain | `WriteProcessMemory` + `CreateRemoteThread` |
| Credential-related strings with network capability | credential/input-capture strings + network or download strings |
| Executable disguised by its name | deceptive name/extension + executable structure |
| Packed or protected executable | packing or high-entropy signs + executable structure |
| Document with active content that can run or fetch code | macro/document action + command or download strings |
| Ransom wording with recovery-inhibiting or payment strings | ransom wording + shadow-copy, boot-recovery or payment strings |

| Tier | Rule |
|---|---|
| **None** | No listed indicator matched. This does not show the file is safe. |
| **Low** | Only weak signals, or a single moderate signal. |
| **Moderate** | One high-severity moderate signal, or two or more moderate signals, with no corroborating combination. |
| **Elevated** | At least one corroborating combination, with at least one moderate signal. |
| **High** | A strong combination, or two or more combinations of which at least one involves a high-severity indicator. |

The result also lists **reasons for uncertainty** specific to the specimen (encrypted entries, possible truncation, no printable strings, single-match indicators, plain text where names may just be prose) and the standing **limitations**. The rule set is versioned (`indicator-rules-2`) and recorded in every export.

### Behavior hypotheses
Hypotheses (Execution, Network, Persistence, Obfuscation, Process manipulation, Credential access, Document-borne code, Impact) are *inferred from detected indicators*. The UI and reports always separate **detected facts** from the **inference**, mark the inference as *not observed*, and give a confidence label:

| Confidence | Rule |
|---|---|
| **low** | One supporting indicator, or only weak ones. |
| **moderate** | Two or more supporting indicators including at least one moderate signal, or a corroborating combination that includes this category. |
| **high** | Two or more moderate signals **and** a strong combination that includes this category. |

A plain executable with no suspicious strings produces no hypotheses: structure alone is not behavior.

## Supported formats

Recognised by magic bytes (labels are exactly as shown in the app):

| Family | Formats |
|---|---|
| Executables and code | Windows PE executable · DOS MZ executable · ELF executable / library · Mach-O executable · Mach-O universal binary · Java class file · WebAssembly module · Android Dalvik executable (DEX) · Windows shortcut (.lnk) |
| Documents | PDF document · RTF document · OLE2 compound file (legacy Office / MSI) · Compiled HTML help (CHM) |
| Archives and packages | ZIP-based container (detected sub-types: Word, spreadsheet, presentation, OpenXML package, APK, JAR, EPUB, OpenDocument) · 7-Zip archive · RAR archive · XZ archive · GZIP archive · BZip2 archive · TAR archive · Zstandard archive · LZ4 archive · Microsoft Cabinet archive · Unix ar archive (.a / .deb) · RPM package · ISO 9660 image |
| Images | PNG image · JPEG image · GIF image · TIFF image · Photoshop document · BMP image · Windows icon · WebP image |
| Media and fonts | Ogg media · FLAC audio · Matroska / WebM media · WAV audio · AVI video · MP3 audio · MP4 media · QuickTime media · WOFF font · WOFF2 font · OpenType font · TrueType font |
| Data and forensic artefacts | SQLite database · Windows event log (EVTX) · Windows registry hive · Packet capture (pcap) · Packet capture (pcapng) · Windows minidump |
| Text | plain text (with XML, HTML, UTF-16 and script/shebang recognition) |

**Structure parsing** is implemented for PE, ELF and ZIP. **Integrity checks** exist for PE, ZIP, PDF, PNG, JPEG, GIF and SQLite. Other formats are identified but not parsed.

**Limits.** Files up to **25 MB** are analyzed; larger files are rejected with a clear message. Empty files, folders and unreadable files produce an error, never a crash. Malformed and truncated input is handled defensively (parsers are bounds-checked and covered by tests).

## Cases, reports and exports

**Reports** are generated from the findings model. A report contains: case information, specimen identification and confidence, fingerprints, methodology, structure and integrity results, entropy summary and chart, string summary, risk assessment with reasoning and uncertainty, every indicator with its evidence, behavior hypotheses with explicit limitations, analyst notes, examination date and time, and a disclaimer.

| Export | Contents |
|---|---|
| **PDF** | The formatted report (A4, page numbers, tables, finding cards, entropy chart). |
| **TXT** | The same report as plain text. |
| **JSON** | The complete structured findings (`cyberlab-forensics/findings`, schema version 1). No specimen bytes. |
| **CSV** | One of: *indicators*, *evidence locations* (offset, length, encoding, context), *behavior hypotheses*. Spreadsheet formula characters in specimen-derived text are neutralised. |
| **Case JSON / CSV** | A whole case: details, activity history and all saved examinations. |

A complete example is included: [docs/sample-report.pdf](docs/sample-report.pdf), generated from a synthetic specimen with `node tools/make-sample-report.js`.

**Case files** live in IndexedDB in your browser and are never sent anywhere. Each case has a name, a unique reference ID, notes, saved examinations and an activity history.

**What is saved.** Findings only: hashes, metadata, assessment, indicators with offsets, behavior hypotheses and your notes. **Specimen bytes are never saved.** Specimen-derived text (URLs, IP addresses, string snippets around matches, PE section names) is **off by default** and is saved only if you tick the option in the save dialog. The store enforces this itself and refuses a record that contains binary data, or text that its own flag says is excluded.

## Security and privacy

| Guarantee | How it is enforced and verified |
|---|---|
| Specimens are never executed or rendered. | Bytes are only read and parsed; there is no `eval`, `Function` or HTML insertion. A source-level test scans every script for these. |
| Nothing leaves the page. | The CSP is `default-src 'none'; connect-src 'none'; script-src 'self'; …`. A browser test tries `fetch`, XHR, `eval`, an injected inline script, a remote image and a remote script from inside the page and asserts all are blocked. |
| File-derived text cannot inject markup. | All dynamic text uses `textContent`. A browser test loads a file named `<img src=x onerror=…>` containing `<script>` and asserts nothing executes. |
| No unnecessary persistence. | Only the opt-in case store (IndexedDB) persists data; no cookies and no `localStorage`/`sessionStorage`. A browser test asserts the database holds no specimen text after a default save. |
| Safe downloads. | Exports are files generated locally from findings (never the specimen itself) and are offered as downloads; nothing is opened automatically. |
| No real malware in the repo. | A test fails if a PE, ELF or Mach-O binary is committed. All fixtures are synthetic. |
| No offensive capability. | The project contains no execution, sandboxing, persistence or evasion code. |

The security tests themselves are checked: each guard was verified to fail when a violation (for example `innerHTML`, `fetch`, `unsafe-inline`, a committed binary) is injected. See [SECURITY.md](SECURITY.md) for reporting.

**Privacy caveats you should know:** saved cases are stored **unencrypted** in your browser profile (file names, hashes and your notes are visible to anyone with access to that profile; clearing site data deletes them). The CSP is delivered as a `<meta>` tag, which cannot express `frame-ancestors`; static hosts such as GitHub Pages do not let you set response headers.

## Testing

Requirements: **Node 20+** for the unit suites. The browser suites additionally need Python 3, Playwright with Chromium, and (optionally) `qpdf` and `pdfinfo` for independent PDF validation.

```bash
npm test            # unit + source-security suites (Node only, no install step)
npm run test:e2e    # headless-Chromium suites (pip install playwright && playwright install chromium)
```

| Suite | Covers |
|---|---|
| `engine.test.js` | Original regression tests (hashing, signatures, entropy, strings, scoring, PDF smoke test). |
| `identify.test.js` | SHA-256/1/512 against Node's crypto, the SHA-256 fallback, every signature, weak-magic rejection, extension-versus-signature cases, ZIP parsing, truncated and malformed input, hex dumps. |
| `evidence.test.js` | Keyword boundaries, exact offsets (ASCII and UTF-16), URL and IP classification, retention of flagged strings, 25 MB and random inputs, hostile file names, non-execution of script content. |
| `assessment.test.js` | Every tier rule, every combination, "entropy / extension / keyword are never proof", behavior confidence rules, uncertainty reasons, no numeric score. |
| `viewer.test.js` | Offset and pattern parsing, whole-file search, and that every occurrence length covers exactly the matched bytes. |
| `findings.test.js` | Findings schema, redaction of specimen text, JSON round-trip, CSV safety and structure, report contents and wording. |
| `cases.test.js` | Case lifecycle, validation, uniqueness, activity log, cascade delete, and the privacy invariants (no binary, no smuggled text). |
| `pdf.test.js` | PDF structure (exact xref offsets and stream lengths), page numbering, escaping, pagination, non-ASCII handling, plus `qpdf`/`pdfinfo` validation when installed. |
| `security.test.js` | Source scan for forbidden APIs, CSP strength, local-only scripts, no dependencies, no binaries in the repo. |
| `docs.test.js` | README accuracy: the formats, rules, numbers, links, file names and version it states are checked against the code. |
| `e2e.py` | Specimen workspace in a real browser: hashes, comparison panel, hex viewer, search, evidence-to-hex linking, filters, hostile input. |
| `e2e_cases.py` | Exports (valid PDF/JSON/CSV/TXT downloads), the full case lifecycle, persistence across reloads, and the stored-data privacy checks. |
| `e2e_static.py` | Static hosting: the exact Pages artifact under a subpath, the branch-root layout, and `file://`; no 404s, no console errors, CSP enforcement. |

All fixtures are harmless synthetic bytes. Nothing is executed.

## Deployment

The app is a folder of static files, so any static host works.

**GitHub Pages (recommended).** The included workflow `.github/workflows/pages.yml` runs the tests and publishes the app folder (without its tests). Enable it once under **Settings → Pages → Build and deployment → Source: GitHub Actions**, then push to `main`.

**GitHub Pages from a branch.** Choose *Deploy from a branch* and the root folder. The root `index.html` redirects to `cyberlab-forensics/`.

**Other hosts and local use.** Upload `cyberlab-forensics/` to any static host (Netlify, Cloudflare Pages, S3, nginx), or open `index.html` from disk. Use HTTPS (or `localhost`/`file://`): SHA-1 and SHA-512 require a secure context, and the app says so if they are unavailable.

## Known limitations

- **Static only.** Nothing is executed, emulated or unpacked, so packed, encrypted or obfuscated content is invisible, and absence of indicators proves nothing. Trivial obfuscation defeats keyword matching; no signature database, YARA rules or reputation lookups are used.
- **Heuristic rules are small and generic.** 55 terms and 9 combinations will miss things and will flag security documentation and training material. Indicators are prompts for review, not findings about behavior.
- **Parsing depth is limited.** PE/ELF/ZIP are parsed (no import tables, resources, certificates or .NET metadata; Mach-O, OLE2 and PDF are identified but not parsed, so PDF and Office-macro detection relies on strings and ZIP entry names). Archive contents are listed but not decompressed.
- **Strings** are ASCII and UTF-16LE only; no UTF-8 multibyte, XOR or base64 decoding.
- **Whole file in memory** (up to 25 MB). Large inputs are processed in chunks, but analysis is not offloaded to a Web Worker.
- **Cases are local and unencrypted**, can be wiped with browser data, and do not sync. Export a case JSON for a durable copy.
- **Hex viewer needs the original file** during the session. If the file is moved or changed on disk after loading, the viewer shows an error instead of bytes.
- **PDF reports** are ASCII only (non-ASCII becomes `?`, and the report says so; the JSON keeps the original text) and use approximate Helvetica metrics.
- **Browser coverage.** Automated tests run in Chromium. Current Firefox and Safari should work but are not tested automatically.
- **Accessibility.** The UI has ARIA labels, visible keyboard focus, a keyboard-operable hex viewer and reduced-motion support, but it has **not** had a formal audit or screen-reader testing and has no skip link.
- **Time stamps** are shown in your local time zone; exports include UTC.

## Roadmap

- OLE2 stream listing and VBA macro detection; PDF object-level parsing (`/JS`, `/OpenAction`, embedded files).
- PE imports, resources and certificate inspection; Mach-O parsing.
- Optional string decoding (base64, single-byte XOR) with clear provenance.
- User-defined local rules (YARA-style) and a rules editor.
- Passphrase-encrypted case storage with Web Crypto, and case import.
- Web Worker analysis (with a `worker-src 'self'` CSP) for very large files.
- Compare two specimens (hash, strings and structure diff).
- Firefox and WebKit in CI; accessibility audit and skip link; localisation.

## Contributing

Contributions are welcome; please read [CONTRIBUTING.md](CONTRIBUTING.md). New detection logic needs a test that shows the evidence, the benign case and the wording; new features must not weaken any guarantee in [Security and privacy](#security-and-privacy).

## License

Released under the [MIT License](LICENSE).

---

<div align="center">

**CyberLab Forensics Workbench** · static analysis, explained

</div>
