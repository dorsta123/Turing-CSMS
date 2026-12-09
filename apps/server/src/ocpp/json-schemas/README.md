# OCPP 1.6 JSON Schemas

**These files are not authored here. They are redistributed verbatim.**

## Provenance

| | |
|---|---|
| Author | Open Charge Alliance — <https://www.openchargealliance.org/> |
| Work | OCPP 1.6 specification package (core, 2019-12) and OCPP 1.6 Security Whitepaper edition 3 (2020-03) |
| Obtained via | `github.com/SAP/e-mobility-charging-stations-simulator` |
| Upstream paths | `docs/ocpp16/schemas/json/` (56 files) and `docs/ocpp16/security-schemas/` (22 files) |
| Upstream commit | `fb66c0f8` (2026-02-24) — the only commit in either directory's history |
| Licence | Creative Commons Attribution-NoDerivatives 4.0 International — <https://creativecommons.org/licenses/by-nd/4.0/> |

`1.6/` holds all 78 files, flattened into one directory. They are byte-for-byte
identical to the upstream copies; `cmp` reports zero differences.

## Do not edit these files

The licence permits verbatim redistribution with attribution and forbids
distributing modified versions. Keeping them untouched is therefore both an
engineering decision and a licence condition.

Two declarations in them are incompatible with Ajv, which speaks draft-07:

- 56 core files declare `draft-04` and use the pre-2016 `id` keyword
- 22 security files declare `draft-06`

These are rewritten **in memory at load time** by `../schemas.ts`, which never
writes to disk. See the comment on `toDraft07` there for why that rewrite is
safe for this particular set of schemas.

If you need to change validation behaviour, change the loader. If upstream
publishes errata, re-copy the files and update the commit above.

## Known quirks, preserved deliberately

- `additionalProperties: false` appears on `type: "string"` subschemas in many
  files. The keyword only constrains objects, so these are inert.
- `GetInstalledCertificateIdsResponse.json` carries `additionalItems: false`
  next to an object-form `items`, where it is likewise inert. The same file
  carries `javaType`, a leftover from a Java code generator — not a JSON Schema
  keyword, and ignored by Ajv.
- `ClearChargingProfile.json` has a *property* named `id` alongside the
  draft-04 `id` keyword. The loader's rewrite is top-level only for this reason.

None of these affect validation. They are also positive evidence that the files
are unmodified — a cleaned-up copy would not contain them.
