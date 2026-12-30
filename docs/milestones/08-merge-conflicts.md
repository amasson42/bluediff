# 8. Merge conflicts

**Done when:** for a Blueprint changed on both sides of a pull request, the page shows what each side changed and where they collide.

Bluediff stays read-only: it shows what to redo in the Unreal editor, and does not write a merged file.

## Compare three versions

- [x] Compare the common ancestor with each side, then sort the changes: only ours, only theirs, the same on both sides, or in conflict
- [x] Say what a conflict is: the same pin, setting or link changed in two ways, or a node changed on one side and deleted on the other. The full list is in the [design](../DESIGN.md#two-sides-and-their-common-ancestor)
- [x] Test files with known conflicts

## Show

- [x] Three graphs next to each other with linked zoom and pan: ours, the common ancestor, theirs
- [x] A single graph with the changes of both sides, each with its own mark, and conflicts apart
- [x] List of conflicts first, then the other changes; a click goes to the node
- [x] Drop three files on the standalone page

## In the forge

- [x] Find the pull requests that have a conflict. All forges list the files that collide, and show them among the changed files: the "Conflict" button is there, next to "Graph"
- [x] Get the three versions in Gitea, Forgejo and GitLab
- [x] A clear message when only one side changed the file, or when there are several common ancestors. For the second, only in GitLab: see the limits

## Limits

- Two branches that were merged into each other before can have several common ancestors. The pages of Gitea and Forgejo do not say it, and Bluediff then uses the one that the forge chose, without a message. Some changes can be shown on the wrong side.
- A file that the target branch renamed is not followed: it is looked for at its old path only.
- The value of a structure counts as one setting: two sides that changed different parts of it are in conflict.
- The conflicts of the test files are made on the content of real Blueprints, not saved by the Unreal editor. One set is three real versions of a public Blueprint.
