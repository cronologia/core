# ADR-0012 — A project can start inside the portal's repository

- **Status:** accepted (2026-12-27, by the owner)
- **Relates to:** ADR-0005 (when a subject becomes its own repo); ADR-0009
  (published state is verified by content); `skills/bootstrap-project`;
  `cronologia.github.io/projects/README.md`

## Context

A new chronology used to need a new repository first. Creating one and enabling
Pages are steps only the owner can take, so a researched subject waited on them.
The owner's decision for the Centro Dom Vital: build it in the portal's
repository, in a generic way, and move it to its own repository later.

## Decision

1. **A project may live in `cronologia.github.io/projects/<id>/`.** The folder is
   a complete project, the same files `tools/new-project.sh` writes for a
   repository. Nothing in it knows that it is hosted.
2. **It is served at `/<id>/`**, the address a repository named `<id>` would have.
   The portal's `build-projects.js` copies the project's `docs/` there, and CI
   fails when the copy is out of date. Moving a project changes no address.
3. **The folder is the only switch.** While `projects/<id>/` exists, the portal,
   `build-drift.py` and `published-drift.py` read the project from there, even if
   a repository of the same name has been created. When the folder goes, they
   read the repository. There is no list of hosted projects.
4. **Two things are not duplicated.** A hosted project carries no copy of the
   shared skills, because the portal's serve it, and its own `docs/` is not committed,
   because `/<id>/` is.
5. **It leaves with its history**, by `git subtree split`. The steps are in the
   portal's `projects/README.md`.

This changes where a project may live, not whether it should exist. The sourcing
floor of `bootstrap-project` applies before anything is published, and ADR-0005
still decides splits from an existing project.

## Consequences

- A project's workflows sleep while it is hosted. The portal runs their
  equivalents for every hosted project: `projects.yml` and `projects-weekly.yml`.
- A pull request can touch both the portal and a project, so two hosted projects
  worked on at once can conflict in the portal's generated pages. Rebuild those
  pages; do not merge them by hand.
- The rest of the family's tools (`xref.py`, `dataset-query.py`) take a path, so
  they work on `cronologia.github.io/projects/<id>` as they are.
