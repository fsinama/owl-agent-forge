---
name: git-changelog
description: Generate a CHANGELOG section from Git history. Use when preparing a release.
tags: [git, release]
intents:
  - write release notes
  - summarize commits between two tags
allowed-tools: Bash, Read
---

## Instructions

Run git log between the previous tag and HEAD, group commits by Conventional Commit type.

## Output

A Markdown section headed by the version number.
