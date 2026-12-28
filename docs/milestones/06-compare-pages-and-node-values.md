# 6. Compare pages and values on nodes

**Done when:** comparing two branches shows the graphs before a pull request exists, and a node shows its values like the Unreal editor does.

## Compare pages

- [ ] Gitea and Forgejo: `/compare/{base}...{head}`, which starts at the common ancestor, and `/compare/{base}..{head}`, which compares the two directly
- [ ] The same page between a fork and its original repository, with LFS files that only the fork has
- [ ] GitLab: `/-/compare/{base}...{head}` in both of its page designs, and with "only incoming changes" on or off
- [ ] Find both commits for certain. A wrong old version is worse than no button
- [ ] Tests on the same list of versions as pull requests

## Values on nodes

- [ ] Booleans as switches, coloured when on, in place of the words "true" and "false"
- [ ] Colours as a coloured square, with the numbers in the details
- [ ] Text values in full, on several lines when they are long, in place of the first 18 characters
- [ ] A changed value still shows the old and the new one, in both views
- [ ] Compare again with the picture of the Unreal editor: wires must stay straight
- [ ] A graph of 1,000 nodes stays usable
