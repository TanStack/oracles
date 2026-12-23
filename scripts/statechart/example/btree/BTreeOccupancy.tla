-------------------------- MODULE BTreeOccupancy ---------------------------
EXTENDS Naturals
\* Illustrative cardinality projection. One cut before use and one per action.
\* 40 integer keys, one NaN key, and two infinities. Signed zeros share a key.
\* This is a permissive capacity model. It does not encode the input grammar.
CONSTANT MaxKeys
VARIABLE size

Init == size = 0
Grow == /\ size < MaxKeys
        /\ size' = size + 1
Shrink == /\ size > 0
          /\ size' = size - 1
Stay == UNCHANGED size
\* Classify an observed drop of more than one key to zero as Clear.
\* A drop from one to zero is always Shrink regardless of which API was used.
Clear == /\ size > 1
         /\ size' = 0
Next == Grow \/ Shrink \/ Stay \/ Clear
Bounded == size \in 0..MaxKeys
=============================================================================
