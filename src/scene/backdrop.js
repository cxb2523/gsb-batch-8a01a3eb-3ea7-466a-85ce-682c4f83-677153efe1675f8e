// What is behind the ridge. A backdrop entry (see src/looks/backdrop) can paint a picture
// for the whole screen, put things of its own in the scene, or both. The picture is drawn
// once a frame into a texture; the ground behind the scene, the ridge's curtains and the
// fade of its lines all read that texture at their own pixel, so the ridge hides itself
// over any picture just as it does over a flat colour.
import { DoubleSide, Group, Mesh, NodeMaterial, PlaneGeometry } from 'three/webgpu';
import { positionGeometry, rtt, screenUV, uv, vec2, vec4 } from 'three/tsl';

export function createBackdrop({ scene, shared, resolution, pixelRatio, renderer }) {
  // The backdrop that is up: what make() gave, once put() has taken it.
  let on = null;
  // The ground is painted by a sheet of its own that fills the screen behind everything
  // else, wherever the camera stands, so that it belongs to its backdrop and can be made
  // ready with it.
  const sheet = new PlaneGeometry(2, 2);

  // Makes `entry`'s backdrop without putting it up. Gives back the ground, a colour node
  // for what is behind a pixel, the veil, if the backdrop has one: what it would paint the
  // ridge's curtains with, and whether the backdrop is `solid`: hidden outright by the
  // ridge, whose lines then fade into the veil rather than into the picture. `pictured`
  // says whether there is a picture at all, for a line style that would show the
  // surroundings in itself. `group` holds everything the backdrop draws, so it can be
  // compiled before it is seen; the whole goes to put(), or is disposed of.
  function make(entry) {
    // The renderer is handed on for a backdrop that draws a scene of its own into its picture.
    const context = { ...shared, resolution, pixelRatio, renderer, uv: uv() };
    // Everything this build allocates, so a failure part-way can give it all back. None of
    // it has touched the scene yet: the backdrop in `on` keeps drawing while this is made.
    let made = null;
    let picture = null;
    let material = null;
    let group = null;
    try {
      made = entry.build ? entry.build(context) : {};
      const colour = made.colour ?? entry.colour?.(context);
      // The ground starts as the flat colour; a picture replaces it below.
      let ground = shared.background;
      // The texture the picture is drawn into, if there is a picture.
      if (colour) {
        // The picture's own coordinates run from the bottom left corner, as a texture's do;
        // the screen's run from the top left.
        picture = rtt(colour, null, null, { depthBuffer: false });
        ground = picture.sample(vec2(screenUV.x, screenUV.y.oneMinus())).rgb;
      }
      if (entry.props) Object.assign(made, entry.props({ ...context, ground }));
      material = new NodeMaterial();
      material.side = DoubleSide;
      material.depthTest = false;
      material.depthWrite = false;
      material.fog = false;
      material.lights = false;
      material.vertexNode = vec4(positionGeometry.xy, 0.5, 1);
      material.colorNode = ground;
      const behind = new Mesh(sheet, material);
      behind.frustumCulled = false;
      // Drawn before anything else in the scene.
      behind.renderOrder = -1;
      group = new Group();
      group.add(behind);
      if (made.object) group.add(made.object);
      // `groundAt(uv)` is the ground at any screen point, 0 to 1 from the top left, for a
      // filter that wants to tell the ridge from what is behind it.
      const groundAt = (at) => (picture ? picture.sample(vec2(at.x, at.y.oneMinus())).rgb : shared.background);
      return {
        group, ground, groundAt, veil: made.veil ?? entry.veil ?? null, solid: !!(made.solid ?? entry.solid), pictured: !!picture,
        frame: (tick) => made.frame?.(tick),
        dispose() {
          made.dispose?.();
          // The texture, and the material that drew into it.
          picture?.dispose();
          material.dispose();
        },
      };
    } catch (error) {
      // The build failed before the backdrop was put up: give back everything it made,
      // leaving the one in `on` in the scene and untouched. A disposal that itself throws
      // must not keep the rest from being released; the build's error is the one to throw.
      for (const release of [() => made?.dispose?.(), () => picture?.dispose(), () => material?.dispose()]) {
        try {
          release();
        } catch (disposalError) {
          error.cause ??= disposalError;
        }
      }
      throw error;
    }
  }

  // Puts up a backdrop that make() made, in place of the one that was up, and gives it back.
  // The new group joins the scene before the old one leaves, so a failure here never leaves
  // the scene with nothing: the old backdrop is only removed once the swap is done.
  function put(made) {
    const old = on;
    scene.add(made.group);
    on = made;
    if (old) {
      scene.remove(old.group);
      old.dispose();
    }
    return made;
  }

  // The new backdrop is made before the old one is let go, so one that fails to build
  // leaves the old in place.
  function set(entry) {
    return put(make(entry));
  }

  // `tick` is the frame's `{ seconds, dt, camera, ... }`.
  function frame(tick) {
    on?.frame(tick);
  }

  return { set, make, put, frame };
}
