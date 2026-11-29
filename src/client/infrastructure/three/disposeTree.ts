// Frees what a removed part of the scene owned. Furniture is rebuilt on every layout change, so its geometries,
// materials, textures and CSS2D label elements must go with it; only the shared cache (see resources.ts) survives.
import type * as THREE from 'three';
import { isSharedResource } from './resources.ts';

interface Css2DLike { isCSS2DObject?: boolean; element?: { remove?: () => void } }
interface MeshLike {
  geometry?: THREE.BufferGeometry;
  material?: THREE.Material | THREE.Material[];
}
interface TextureHolder { isTexture?: boolean }

/** Whether a material property points at a texture (map, emissiveMap, normalMap, and so on). */
const heldTextures = (material: THREE.Material) =>
  Object.values(material as unknown as Record<string, unknown>)
    .filter((value): value is THREE.Texture => !!value && (value as TextureHolder).isTexture === true);

/**
 * Disposes everything under `root` that was made for this one build: geometries, materials and the textures they hold,
 * and removes CSS2D label elements from the DOM (three does not do that when a parent is dropped). Shared resources are
 * left alone. The objects stay in the tree; the caller removes them.
 */
export function disposeSubtree(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse(object => {
    const css = object as unknown as Css2DLike;
    if (css.isCSS2DObject && css.element?.remove) css.element.remove();
    const mesh = object as unknown as MeshLike;
    if (mesh.geometry?.isBufferGeometry) geometries.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!material) continue;
      materials.add(material);
      for (const texture of heldTextures(material)) textures.add(texture);
    }
  });
  for (const texture of textures) if (!isSharedResource(texture)) texture.dispose();
  for (const material of materials) if (!isSharedResource(material)) material.dispose();
  for (const geometry of geometries) if (!isSharedResource(geometry)) geometry.dispose();
}
