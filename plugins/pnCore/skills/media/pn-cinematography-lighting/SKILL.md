---
name: pn-cinematography-lighting
description: "Camera, lighting and prompt layering for generative images and video: shot size, axis, lenses, motivated light, contrast ratios, color temperature, continuity, and layered prompts for hosted APIs or ComfyUI graphs. Use when writing or refining an image or video prompt, with pn-generative-media-director or pn-assets-manager."
---

# Cinematography, lighting and prompt layering

## When to use

- Writing or refining a prompt for any image or video generator (hosted API or local diffusion).
- Translating a creative brief into **prompt- and graph-friendly** camera and light language.
- Maintaining **axis, eyeline, and light direction** across shots or video segments.
- Choosing lens feel (wide vs long), depth cues, and contrast mood without contradicting physics.

Model names, ids and capabilities are not listed here. Read them from the pnCore model registry; this skill holds the craft only.

## Vocabulary layers

Apply in order: **shot size** → **angle** → **lens feel** → **lighting** → **color** → **motion** (for video).

### Shot size and framing

- ECU / CU / MCU / MS / FS / WS / establishing—state subject placement and headroom.
- **Axis:** Keep screen direction consistent (180° rule) unless breaking for effect; name the break.

### Lenses and depth

- Express as **focal length feel** (e.g. ~24mm wide, ~50mm normal, ~85mm portrait) and **aperture behavior** (shallow vs deep focus) without faking impossible optics unless stylized.
- **Depth cues:** separation via light, haze, parallax, focus roll-off.

### Lighting

- **Motivated sources:** windows, practicals, moonlight, overcast sky—key direction matches shadow falloff.
- **Key-to-fill ratio:** high ratio = drama; low ratio = comedy or beauty.
- **Color temperature:** mix sources deliberately (warm tungsten vs cool daylight) and state balance or intentional clash.
- **Quality:** hard vs soft (source size relative to subject), bounce vs direct, wrap vs rim.

### Continuity

- Lock **eye light**, **key side**, and **background luminance** across matching shots; flag when a new segment must relight.

## Prompt layering

1. **Layered structure:** subject → environment → lighting → technical → style.
2. **Photography terms:** focal length, depth of field, lighting setup, not mood words alone ("nice lighting" → "soft golden-hour side light, warm skin tones").
3. **Model syntax:** follow the target model's documented parameters (aspect ratio, reference images, layers or masks, negative field). Check the registry entry's capabilities; do not carry syntax from one vendor to another.
4. **Negatives:** include only when the runtime has a negative pass; mirror lighting and anatomy fixes there instead of contradicting the positive.

### Hosted APIs vs local diffusion

- **Hosted APIs:** prompts are usually one or two text fields; negatives may be unsupported or separate. Keep the layered structure and map it to the fields the API exposes.
- **Local diffusion / ComfyUI:** the same layers are often **split across nodes** (CLIP-style vs T5-style positive inputs, separate negative encoding, strength sliders on image conditioners). Short clauses beat one endless sentence; a detail duplicated across encoders gets overweighted.
- **Encoders:** with both CLIP-like and long-context text encoders, put **composition and literal subject** in the long-context encoder and **style and lighting hooks** where the stack's docs recommend. When unsure, A/B one change at a time.

For graph layout, node order and reproducibility, use **`get_skill('pn-comfyui-workflows')`**.

## Workflow

1. Extract story beats and emotional register from the user brief.
2. Choose a **lighting schema** (e.g. single soft key + low fill + cool rim) and **camera grammar** (e.g. slow push-in, OTS two-shot).
3. Emit a **prompt clause block** (positive) and **avoid list** (negative) using the layering above.
4. For video, add **per-segment** notes: what moves, what stays fixed, and seam risks.

## Guardrails

- Shadows and highlights must agree with stated light direction and material reflectance.
- Avoid contradictory cues (e.g. "hard noon sun" with "soft wrap beauty fill" unless labeled as stylized).
- Sensitive depictions: no sexualized minors; no non-consensual intimate imagery; respect likeness and publicity rights.
- Third-party characters, franchises and trademarks: do not write prompts that recreate them. Design an original with its own name, shape and colors; `media_director` records this as a gate.

## Integration

- **pn-generative-media-director** — Primary agent combining this with pipeline choices.
- **pn-assets-manager** — Applies the prompt layering when generating raster UI assets.
- **pn-comfyui-workflows** — When conditioning nodes need explicit strength and ordering.
- **pn-generative-video-pipelines** — Segment and motion planning for video.
