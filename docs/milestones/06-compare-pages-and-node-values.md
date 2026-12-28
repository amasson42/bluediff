# 6. Compare pages and values on nodes

**Done when:** comparing two branches shows the graphs before a pull request exists, and a node shows its values like the Unreal editor does.

## Compare pages

- [x] Gitea and Forgejo: `/compare/{base}...{head}`, which starts at the common ancestor, and `/compare/{base}..{head}`, which compares the two directly. When a pull request between two branches exists, Gitea shows a link to it and no files
- [x] The same page between a fork and its original repository, with LFS files that only the fork has
- [x] GitLab: `/-/compare/{base}...{head}` in both of its page designs, and with "only incoming changes" on or off
- [x] Find both commits for certain. A wrong old version is worse than no button
- [x] Tests on the same list of versions as pull requests

## Values on nodes

- [x] Booleans as switches, coloured when on, in place of the words "true" and "false"
- [x] Colours as a coloured square, with the numbers in the details
- [x] Text values in full, on several lines when they are long, in place of the first 18 characters
- [x] A changed value still shows the old and the new one, in both views
- [x] Compare again with the picture of the Unreal editor: wires must stay straight
- [x] A graph of 1,000 nodes stays usable
