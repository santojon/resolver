# Provenance

`@santojon/resolver` carries logic ported from the author's own Deck Shelves 3.x line: the
manual order, the way a composite shelf joins its sources, how shortcuts of the same name are kept
once, the weights and threshold of a weighted group, how a single reversed sort key reverses the
whole order with ties kept stable, hour and day ranges that wrap past midnight or the new year, and
the hour-by-hour search for when a condition next changes. That logic was rewritten to read a
snapshot of fields instead of the Steam client's objects. It holds no filter type, sort key or rule
kind of its own: it reads them through definitions the caller passes. Its conditions are the Deck
Shelves core's own shape; the earlier line's filter trees are converted by the core before they
reach it. The definitions, field and clock conditions, three-valued logic, results with their
state, and the seeded random order follow the Deck Shelves resolver specification; the random order
hashes with FNV-1a and mixes with the MurmurHash3 finalizer, both public-domain algorithms.
