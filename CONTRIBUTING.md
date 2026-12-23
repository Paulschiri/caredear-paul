# Contributing

Thank you for looking. One person maintains this, so please open an issue before writing anything large. People who work in care are especially welcome: telling us that a screen would not work on a real shift is worth more than code.

1. **Set up** as in the [README](README.md), then run `npm run check`.
2. **Read** [CLAUDE.md](CLAUDE.md) and [docs/CARE-DESIGN.md](docs/CARE-DESIGN.md). The care part is `module/`. `engine/` is a copy of Paul, the general engine: open an issue for that, because a change made here would be lost.
3. **Made-up people only:** example.com addresses, NHS numbers in the 999 test range, and Ofcom's drama phone numbers. Never real personal data, in code, tests, issues or pictures.
4. **No new dependencies** without a written reason. There are none today.
5. **Add a test** for each change.
6. **AI stays in the background:** off by default, by name only, and nothing may need it.
7. **Do not add** clinical advice, dosage, or the wording of licensed risk tools.
8. **Write plainly.** A tired carer on a night shift has to understand it.

**Your contribution comes under the [terms for contributors](CONTRIBUTOR-TERMS.md).** You keep your copyright. Everyone gets your work under AGPL-3.0-or-later, and the maintainer may also license it in other ways, paid ones included. Send only work you have the right to give.

The project publishes code. It does not supply a care product: a home that uses it is responsible for its safe use ([why](docs/SAFETY.md)).

## The name

Paul is named in memory of the founder's father, who died in 2026. The code is free to use, change and sell under its licence. The name is not: if you publish your own version, please give it another one, so that people can tell the two apart. [What you may do with the names](NAMES.md).
