// Three.js resources that outlive one build of the office: cached geometries and materials shared by many items, the
// generated textures and the material of the invisible click boxes. When furniture is rebuilt these must stay, so the
// cleanup walks a removed subtree and frees everything that was not marked here.
import type * as THREE from 'three';

const shared = new WeakSet<object>();

/** Registers a resource as shared: later rebuilds never dispose it. */
export function markShared<T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(resource: T): T {
  shared.add(resource);
  return resource;
}

/** Whether a resource may be used again after the subtree that holds it is gone. */
export function isSharedResource(resource: THREE.BufferGeometry | THREE.Material | THREE.Texture) {
  return shared.has(resource);
}
