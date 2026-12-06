# Artifact validation report

- Task ID: `FrmVQLjitvE6KeRwAdpLDr`
- Archive: `smart-calculator-source.zip`
- Archive integrity: PASS (`unzip -tq`; 9 entries)
- External checksum format: PASS (`sha256sum -c` from artifact directory)
- SHA-256: `4000be4f3c3911093fe6e1bb1e0f8249551d4ae35c764e3066a5100bc53fdbb2`
- Internal checksum manifest: PASS (8 source files verified with `sha256sum -c` after extraction)
- Archive root: `smart-calculator-source/`
- Source scope: `experiments/smart-calculator/`
- Source files: 8
- npm unit tests: PASS (5 passed, 0 failed)
- JavaScript syntax checks: PASS
- JSON parsing checks: PASS
- All expected source files: PRESENT and non-empty

The archive contains the complete corrected source project, including README, manifest, tests, HTML, CSS, and JavaScript files. No external dependency or API credential is included.

## GitHub remote verification

The ZIP and checksum were downloaded directly from `saeidsalimibh38-prog/SYNORA` at branch `synora-workspace`, commit `2fd57b6a31fb942a4206cf3cb35cea8fb688cab9`. The downloaded file was identified as a Zip archive, measured at 8310 bytes, passed `unzip -tq`, passed the external `sha256sum -c` check, and passed all 8 entries in the internal `ARCHIVE_MANIFEST.sha256` check. The remote checksum file used the standard `hash  filename` format and measured 94 bytes.
