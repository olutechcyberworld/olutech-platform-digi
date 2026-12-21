# Guide for patch NNNN: <short name>

*Applies after patch <previous>. Read only this file. About <n> minutes.*

## 1. What this patch does
<Plain words. What changes for you, for staff, for customers.>

## 2. What you need to decide
<A table: the question, Claude's proposed answer, and why. A reply of "agreed" accepts them all. None of these blocks the tests unless it says so.>

## 3. Steps
<Numbered, in order. Each step says what you will see when it worked. If the patch deletes a page or a route, the first step after applying it is `rm -rf .next`: the folder holds type files written while the old pages existed, and `npm run check` fails on them until it is deleted.>

## 4. Tests to carry out
<Numbered T1, T2, ... Each has Do and Expect.>

## 5. If something fails
<Exactly what to send: the step or test number, the exact words printed, and where to find them. Never a key.>

## 6. Decisions recorded
<Settled; assumed and to confirm; not done and why.>

## 7. What to do next
<One short paragraph: what to send back, and which patch follows.>
