---- MODULE Counter ----
EXTENDS Integers
VARIABLE count
Init == count = 0
Increment == count' = (count + 1) % 3
Reset == count' = 0
Next == Increment \/ Reset
Bounded == count \in 0..2
====
