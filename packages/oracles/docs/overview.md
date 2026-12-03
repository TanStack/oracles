---
title: Overview
description: Find bugs, tackle difficult changes and build more ambitious software with coding agents.
---

Oracles helps you and your coding agent find bugs, tackle difficult changes and build more ambitious software. Use it with applications, services, tools and libraries.

Define how your software should behave, then check real implementations against those requirements. Your coding agent helps find violations and strengthen the checks as you learn more about the code.

> [!NOTE]
> Outline draft for review. The sections below define the initial page’s coverage.

## Build what you’ve been putting off

Fix bugs you’ve learned to live with. Revisit designs you’ve been afraid to change. Try a more ambitious algorithm. Better verification gives us room to attempt more.

- Coding agents make it cheaper to try different implementations. Oracles helps you check that they do what you intended.
- You decide how the software should behave. The agent builds an oracle to check that behavior across generated inputs and sequences of operations.
- Choose a simple independent model for the behavior: a constraint, a reference calculation or a small simulation. Test whether the oracle notices deliberately introduced faults.

## Start with your own code

- [Try Oracles](./try-oracles.md): paste a prompt into your coding agent. Start with one function, feature or troublesome interaction in a project you know.
- When the agent finds a problem, see the actions that produced it, what should have happened and what the code actually did.
- Optional narrated recording of the same flow; the prompt remains available as text.

## Make the next change easier

- Keep the rules you agreed on and the oracle that checks them, so the next agent can use what you learned.
- Refactor or optimize the implementation while checking that the behavior people rely on still holds.
- When a bug gets through, improve the oracle so later changes are checked for that kind of mistake too.

## Start small

- Use an oracle to thoroughly test one area of your code, then port the tests into your existing unit-test suite.
- Keep an oracle alongside the tests you already have, then [adopt the workflow](./guides/adopt-oracles.md) one behavior at a time.

## Languages and tooling

- The strongest current integration is JavaScript/TypeScript: framework, gap check, lint rules and agent skills.
- Oracles can already be used elsewhere; porting the full toolkit to other languages is a top priority.
- Concrete setup and reference instructions identify the language and tooling they apply to.

## Explore the ideas and the project

- [Understanding Oracles](./concepts/understanding-oracles.md): the testing ideas and their relevance to coding agents.
- [Roadmap](./project/roadmap.md): what better verification could let us build, and what we’re working on next.
- [Contribute and participate](./project/contribute.md): bring difficult code, build the toolkit or join an investigation.

<!-- Sources: package README, intro.md, Kyle’s DB post and release-blog draft, and his audience/language clarification. -->
