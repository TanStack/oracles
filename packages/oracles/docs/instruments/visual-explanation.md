# Visual explanation

Use this during a [law conversation](law-conversation.md) when a concrete
contrast would explain more than another question. Start small. The reader's
response determines whether a second view is useful.

1. **Choose the difference.** Name the caller, ordinary action and moment
   at which a person could tell the readings apart. Identify the first
   unfamiliar step. Show the normal lifecycle first if a word has several
   meanings, such as loaded, visible and still subscribed.
2. **Choose a representation for this case.** Align the same action across
   alternatives. For ordering, use a time strip of values under each action.
   For ownership, show who can supply a change and who can store it. For
   interaction, cross two changes in four cells. For a large corpus, let one
   selected case explain a region. If the example is abstract, give the reader
   a tiny runnable example or clearly labeled simulation in familiar terms.
3. **Expose the mechanism.** Show the state that determines what can happen
   next, what each participant knows then, and the downstream effect. Let
   the reader change one premise cheaply, even by choosing between two
   inline traces. Explain a patch where its effect first differs. Keep the
   source or diff nearby. Check for invisible work and harmless differences.
4. **Make uncertainty legible.** Distinguish observed from hypothetical
   paths and unreachable steps. Label quantities, time and color locally.
   Reserve failure styling for a broken promise. Include relevant denominators
   and negative cases. Do not imply a browser paint from a subscriber trace
   or frequency from adversarial examples. Verify claims and any controls.
5. **Return to the reader.** Show the smallest useful view immediately.
   Use a larger interactive artifact only when it helps them test a premise.
   If they challenge the premise, try the new case and change the view.
   If they understand it, stop. Give a replay and the unresolved
   consequence to the lead, the agent that talks with the developer. This work cannot approve or change a law.

## Example of why the last value can mislead

Illustrative subscriber values for the same rename. The last column alone
would hide the difference.

| Handling of confirmation    | Before | Local edit | Write settles | After sync |
| --------------------------- | ------ | ---------- | ------------- | ---------- |
| Confirmation arrives first  | one    | edited     | **one**       | edited     |
| Updated row available first | one    | edited     | **edited**    | edited     |

Show how dropping the temporary edit reveals whichever value the tab has
underneath it. If the reader asks whether the screen flickers, inspect the
render path or measure a frame. If they ask whether a promise was broken,
check which intermediate observations the API covers.
