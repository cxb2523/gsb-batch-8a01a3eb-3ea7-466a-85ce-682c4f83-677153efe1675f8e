# Community Contribution Integration

This document tracks feature ideas and implementations selected from community forks for potential integration into the TreeGrow main repository.

## Scope

This branch is the integration workspace for evaluating, adapting, implementing, and testing selected community ideas. Each feature is scoped independently; listing a candidate does not imply that the entire source fork will be adopted.

## Integration Principles

- Evaluate feature value and compatibility with the main repository before implementation.
- Prefer adapting designs to the main repository architecture over copying code wholesale.
- Preserve applicable copyright notices, license terms, and contributor attribution when reusing code or assets.
- Add implementation details, tests, and documentation as each feature is developed.

## Candidate Source

- Repository: [241306481/tree-grow-game](https://github.com/241306481/tree-grow-game)
- Developer: [@241306481](https://github.com/241306481)
- Candidate areas: multiplayer gameplay, team-based gameplay, LAN multiplayer, multi-AI support, and player management.

## Integrated Feature Work

### Independent faction control configuration

- Replace the initial PVP/PVE mode selector with independent human/AI control settings for the red and blue factions.
- Show an independent difficulty selector for each AI-controlled faction.
- Support PVP, either PVE orientation, and AI-versus-AI matches.
- Preserve the existing two-faction base deployment flow.
- Do not add player-count, battle-mode, LAN, team, or spectator configuration in this change.
- Adapt match initialization, AI turn scheduling, undo permissions, save compatibility, result presentation, and replay metadata to the new configuration model.

### Configurable map size and reproducible opening

- Add a configurable map area count (20–100, default 50) and an optional unsigned 32-bit seed.
- An empty seed generates a fresh seed automatically; the resolved seed is shown during the match and stored in saves and replay metadata.
- Use an explicit seeded PRNG for Voronoi site generation and an independently derived deterministic stream for initial root placement.
- Record the procedural map generator version alongside the resolved seed for future reproducibility checks.
- The same seed, area count, map dimensions, generator implementation, and selected base areas reproduce the same map and initial root coordinates.
- Gameplay/AI decision randomness remains separate from map and opening generation randomness.
- Preserve compatibility with existing saves that contain the original 50 map sites and no generation-seed metadata.

### Global light and dark themes

- Keep dark mode as the default and add a complete light palette for the menu, setup, match, tutorial, result, and replay interfaces.
- Add a fixed global theme toggle that remains available across screen navigation.
- Persist the selected theme in local storage and restore it before the stylesheet is rendered to avoid a theme flash.
- Theme switching changes presentation only; it does not reload the page or modify match, save, replay, or AI state.
