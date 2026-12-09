# Security policy

## Reporting a vulnerability

Don't open a public issue or pull request for a security problem. Report it privately under **Security** > **Report a
vulnerability** (`https://github.com/santojon/resolver/security/advisories/new`).

Say which version is affected, on which runtime, and how to reproduce it: a request and a snapshot help most. Leave out
real data.

You'll hear back within a few days. The package is kept in spare time, so there is no fixed time for a fix. The fix ships
in a new release, and the advisory is published, with credit unless you'd rather not be named, once that release is out.

## Supported versions

Only the latest release gets security fixes.

## Scope

The engine reads only the data it is given and runs no code from it. Reports are most useful when a request or a
snapshot:

- makes `validateRequest`, `validateSnapshot`, `snapshotFrom` or `decodeSnapshot` throw, or makes `resolve` throw
  on a request in which `validateRequest` finds no error;
- passes validation within the limits it was given and still makes a call grow without bound, apart from the time a
  pattern takes (below);
- reads a name such as `__proto__` or `constructor` from a table that does not hold it as its own;
- changes anything the engine was given.

A `matches` pattern is a regular expression run on each item's text, and the engine does not bound how long it takes.
With patterns from input you don't trust, cap their length with `limits.patternLength` and run resolutions where a slow
one can be stopped. Operators passed to `createEngine` are the caller's own functions and run as such.
