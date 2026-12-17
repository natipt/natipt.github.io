// A Game Boy in the soup toon style.
// Geometry only: game-boy.glb comes from https://github.com/Snokke/game-boy-challenge
// (MIT License, Copyright (c) 2025 Andrii Babintsev; full text in game-boy.LICENSE.txt).
// Their textures, shaders and interactions aren't used: every part just gets a flat toonMaterial color + ink outline.
//
// Unscaled it's about 2.25 wide, 3.72 tall, 0.86 deep, centered on its origin, screen facing +z.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMaterial, addOutlines } from './toon.js';

// one color per part; the keys are the mesh names inside game-boy.glb
export const GAMEBOY_COLORS = {
    'body':               '#cfccc4', // classic grey shell
    'cartridge-pocket':   '#a9a69f', // the slot on the back, a shade darker
    'screen':             '#9bbc0f', // pea-green LCD
    'power-button-frame': '#cfccc4',
    'power-button':       '#8f8d96',
    'power-indicator':    '#e8202a', // the little red battery light
    'volume-control':     '#8f8d96',
    'button-a':           '#a3195b', // magenta A / B
    'button-b':           '#a3195b',
    'button-cross-up':    '#2b2a33', // d-pad (four separate pieces in the model)
    'button-cross-down':  '#2b2a33',
    'button-cross-left':  '#2b2a33',
    'button-cross-right': '#2b2a33',
    'button-select':      '#8f8d96',
    'button-start':       '#8f8d96',
};
const OUTLINE = '#2a1f3d';           // same ink as the other items
const NO_OUTLINE = new Set(['screen', 'power-indicator']); // a flat plane and a tiny dot: outlines look messy on them

// The outline shader pushes each vertex along its normal. This model has hard edges (vertices split at
// every corner), so the pushed-out hull would crack open there. Give the outline a welded copy with
// smooth normals instead; the visible mesh keeps its crisp hard-edged normals.
function smoothForOutline(geo) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', geo.getAttribute('position'));
    if (geo.index) g.setIndex(geo.index);
    const welded = mergeVertices(g, 1e-4);
    welded.computeVertexNormals();
    return welded;
}

const loader = new GLTFLoader();

export async function buildGameboy({ colors = {} } = {}) {
    const palette = { ...GAMEBOY_COLORS, ...colors }; // buildGameboy({ colors: { body: '#ff8fb1' } }) to recolor parts
    const gltf = await loader.loadAsync('game-boy.glb');
    const gameboy = new THREE.Group();
    gameboy.add(gltf.scene);

    gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.material = toonMaterial({ color: palette[o.name] ?? '#ff00ff' }); // magenta = a part missing from the palette
    });

    addOutlines(gameboy, (mesh) => (NO_OUTLINE.has(mesh.name) ? null : OUTLINE));
    gameboy.traverse((o) => {
        if (o.userData.isOutline) o.geometry = smoothForOutline(o.parent.geometry);
    });

    // the parts by name, e.g. gameboy.userData.parts['button-a'], for poking at later
    gameboy.userData.parts = {};
    gltf.scene.traverse((o) => { if (o.isMesh && !o.userData.isOutline) gameboy.userData.parts[o.name] = o; });

    return gameboy;
}
