# 8. Merge conflicts

**Done when:** for a Blueprint changed on both sides of a pull request, the page shows what each side changed and where they collide.

Bluediff stays read-only: it shows what to redo in the Unreal editor, and does not write a merged file.

## Compare three versions

- [ ] Compare the common ancestor with each side, then sort the changes: only ours, only theirs, the same on both sides, or in conflict
- [ ] Say what a conflict is: the same pin, setting or link changed in two ways, or a node changed on one side and deleted on the other
- [ ] Test files with known conflicts

## Show

- [ ] Three graphs next to each other with linked zoom and pan: ours, the common ancestor, theirs
- [ ] A single graph with the changes of both sides, each with its own mark, and conflicts apart
- [ ] List of conflicts first, then the other changes; a click goes to the node
- [ ] Drop three files on the standalone page

## In the forge

- [ ] Find the pull requests that have a conflict. Forges do not show a diff for these files, so choose where the button goes
- [ ] Get the three versions in Gitea, Forgejo and GitLab
- [ ] A clear message when only one side changed the file, or when there are several common ancestors
