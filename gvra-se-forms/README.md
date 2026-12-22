# GVRA SE forms (2027)

Place the official GVRA PDF templates here. These files are **not** committed (see `.gitignore`).

| File | Official source name |
|------|----------------------|
| `form-a.pdf` | Supported Employment Time Sheet 01.2027.pdf |
| `form-b.pdf` | SE Monthly Progress Report 01.2027.pdf |

Expected paths used by the reports app:

- `gvra-se-forms/form-a.pdf` — SE Time Sheet fill template
- `gvra-se-forms/form-b.pdf` — GVRA SE Monthly Report 2027 fill template

Until these PDFs are present, create/submit APIs for `seTimeSheet` and `seMonthly2027` return **503** with a clear message. Do not recreate official PDF layouts in code.
