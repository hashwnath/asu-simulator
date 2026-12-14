import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * GLTFLoader that can read the meshopt-compressed character. Its own module so the loader and the
 * decoder (about 25 KB gzipped) are a separate chunk that avatar.ts imports only when the model
 * streams in, after the first frame, instead of sitting on the critical path.
 */
export function sparkyLoader(): GLTFLoader {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
}
