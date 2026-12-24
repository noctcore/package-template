---
title: Stability
description: What a version number promises, how something is removed, and which versions get fixes.
---

## Before 1.0

A minor release (0.4 to 0.5) may break your code. A patch release (0.4.1 to 0.4.2) does not. Every
break is in the [changelog](../../changelog/) with the change in behaviour and what you have to do.

Pin an exact version until 1.0:

```sh
npm install --save-exact @tplscope/tplpkg
```

## What counts as breaking

- Removing or changing an export, an option or a type. The public API is recorded in the repository,
  so such a change is visible in the pull request that makes it.
- A call that used to work and is now refused.
- A changed default, when a running app would notice.
- A new format for something already stored, such as the name of a key.
- Dropping a Node version, or a version of a peer dependency.

A new export, a clearer error message and a fix that restores documented behaviour are not breaking.

## How something is removed

It is marked `@deprecated` first, so your editor shows it, and the changelog names the replacement.
It is removed in the next minor release at the earliest, and from 1.0 only in a major release.

## Supported versions

| What | Supported |
| --- | --- |
| Package, before 1.0 | The latest release only |
| Package, from 1.0 | The latest minor of the current major. The previous major gets security fixes for six months |
| Node.js | 22 and later |

Report a vulnerability in private: the
[security policy](https://github.com/tplowner/tplpkg/blob/main/SECURITY.md) says how.
