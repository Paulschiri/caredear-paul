# The engine

This is **Paul**, the general program that Caredear Paul runs on: sign-in, the database, the change log, files, tasks, email and signing. Everything about care is in [`module/`](../module).

It is a copy of the parts a care home needs. `engine.json` has the version and a fingerprint of each file, and `npm run paul` checks them.

**Please do not change it here.** The next copy would undo your change. If something in it is wrong, open an issue, and say which file.

- [How a module is written](docs/MODULES.md)
- [The engine's own data](docs/DATA-MODEL.md)

It has the same [licence](../LICENSE), [copyright](../COPYRIGHT) and [rules for the names](../NAMES.md) as the rest.
