# Provenance

`@santojon/resolver` carries logic ported from the author's own Deck Shelves 3.x line: the manual
order, the way a composite joins its sources, how items added by hand with the same name are kept
once, the weights and threshold of a weighted group, how a single reversed sort key reverses the
whole order with ties kept stable, hour and day ranges that wrap past midnight or the new year, and
the hour-by-hour search for when a condition next changes. That logic was rewritten to read a
snapshot of fields instead of a platform's live objects, with the fields it gives a meaning to named
by the caller. It holds no filter type or sort key of its own: it reads them through definitions the
caller passes. The shape of the condition tree (groups as nodes of their own, negation on any node,
filter types known only through definitions), field and clock conditions, three-valued logic, the
group that counts the conditions that pass, results with their state, and the seeded random order
were written for this package; the random order hashes with FNV-1a and mixes with the MurmurHash3
finalizer, both public-domain algorithms.
