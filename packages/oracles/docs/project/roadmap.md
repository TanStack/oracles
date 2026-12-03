---
title: Roadmap
description: Better verification, more ambitious software and an open toolkit to explore what comes next.
---

We can fix bugs we’ve learned to live with. We can revisit designs we’ve been afraid to change. We can build things that used to be too expensive to verify. Oracles is an early toolkit for exploring how far better verification can take software development with coding agents.

> [!NOTE]
> Outline draft for review. Research topics below are candidates for public discussion, not dated delivery commitments.

## What could we build with this?

- More ambitious algorithms, richer behavior and larger changes, with clear checks for what must remain true.
- Repositories where a new human or agent can find the design decisions, run the checks and investigate a surprising result.
- Tools that turn more human judgment into feedback agents can use throughout development.
- As more behavior becomes explicit and enforceable, explore different implementations while keeping the requirements fixed.

## What you can use today

- Agent-led exploration and skills for design, setup, review and evaluating review findings.
- The current JavaScript/TypeScript framework, gap check and lint integration.
- Use with other languages is already possible; explain the current adaptation path and its limits.

## A top priority: other languages

- Port the full toolkit beyond JavaScript/TypeScript.
- Identify the work needed for language-appropriate execution, observation, gap checks, lint/tooling and agent guidance.
- Invite language-specific use cases, experiments and contributors.
- Show actual support status as ports develop.

## An open toolkit for agent-driven development

- Follow Kyle’s LLVM analogy: reusable pieces that other tools and workflows can combine and extend.
- Make it easier to improve a model, generator, driver or check while reusing the surrounding machinery.
- Invite experiments with richer models, new ways to observe behavior and different development workflows.

<!-- The LLVM comparison describes the ambition; it does not establish a shipped IR, pass architecture or universal backend. -->

## Explore agents as optimizing compilers

- Investigate turning high-level behavioral specifications into concrete plans and implementations, then compare implementations against the same requirements.
- Explore progressively lowering specifications into code with agents choosing and checking implementation strategies.
- Trade quick, inexpensive generation against spending more computation to improve runtime speed, memory use or bundle size.
- Use representative workloads and explicit budgets to judge those improvements.
- Strengthen the models with formal techniques where useful, including Lean proofs and TLA+/TLC model checking, then connect them to checks against production code.

## Compare approaches on real repositories

- Kyle is building shared evaluation infrastructure for comparing models, generators and agent strategies.
- Measure which approaches find bugs fastest, with what computational and token cost.
- Investigate which models and checks remain useful as implementations change.
- Make improvements reusable: a better generator, model-checking technique or agent strategy can benefit existing oracles.

## Active investigations to curate

- Fault injection, recovery and guided exploration: clearly labeled design work.
- Faster feedback, clearer diagnostics and usable interfaces for new integrations.
- Select public examples from reviewed research; keep internal notes and open proposals in their proper status.

## How priorities evolve

- Evidence, experience with real codebases and participant feedback.
- Link current proposals and their status; avoid invented schedules.
- [Contribute or join the investigation](./contribute.md).

<!-- Sources: Kyle’s direction, language priority and December 3 release-blog draft; local research/proposal material and open PRs. Compiler and formal-tool integration remain research directions; the shared evaluation infrastructure is work in progress. -->
