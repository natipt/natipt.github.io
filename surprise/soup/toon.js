import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'; // for ownOutline

// ---------------------------------------------------------------------------
// "Marker" toon shading
// ---------------------------------------------------------------------------
// MeshToonMaterial normally snaps lighting into gray steps. We swap in our own
// step function so each step is a *color* (shadows are blue-violet, not just darker),
// like shading drawn with a few markers instead of a smooth gradient.
//
// c = how much a surface faces the light, 0..1 (0.5 is the edge between lit and unlit).
// Below steps.x -> colors[0], then colors[1], colors[2], and above steps.z -> colors[3].
// The final color is (step color) x (light color) x (material color).

// shadowLevel: inside a cast shadow, c is capped at this value, so a shadowed spot gets the band
// a surface facing that far from the light would get (0.5 -> colors[1] with the steps below).
export function makeRamp(colors, steps, shadowLevel = 0.5) {
    return {
        uRamp: { value: colors.map(c => new THREE.Color(c)) },
        uSteps: { value: new THREE.Vector3(...steps) },
        uShadowLevel: { value: shadowLevel },
    };
}

// shadow ramp shared by every toon material
export const defaultRamp = makeRamp(
    ['#0f75a8', '#1db1c0', '#7ddced', '#edfffc'], // color bands
    [0.45, 0.6, 0.84],                            // where each new color starts
    0.5,                                          // where cast shadows land
);

const rampShader = /* glsl */`
uniform vec3 uRamp[ 4 ];
uniform vec3 uSteps;
uniform float uShadowLevel;
float toonShadow = 1.0; // cast shadow for the light being processed: 1 = lit, 0 = blocked (set in toonLightsBegin)
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
    float c = dot( normal, lightDirection ) * 0.5 + 0.5;

    // cast shadow: snap to in/out at 0.5 (with a ~1px soft edge), then cap c so a shadowed spot
    // is treated like a surface turned away from the light, and drops into a ramp band
    float sa = max( fwidth( toonShadow ), 1e-4 );
    float lit = smoothstep( 0.5 - sa, 0.5 + sa, toonShadow );
    c = min( c, mix( uShadowLevel, 1.0, lit ) );

    float aa = max( fwidth( c ), 1e-4 ); // soften each step edge by about a pixel (never 0: smoothstep needs edge0 < edge1)
    vec3 col = uRamp[ 0 ];
    col = mix( col, uRamp[ 1 ], smoothstep( uSteps.x - aa, uSteps.x + aa, c ) );
    col = mix( col, uRamp[ 2 ], smoothstep( uSteps.y - aa, uSteps.y + aa, c ) );
    col = mix( col, uRamp[ 3 ], smoothstep( uSteps.z - aa, uSteps.z + aa, c ) );
    return col;
}
`;

// three.js normally does `directLight.color *= getShadow(...)` for each directional light: a plain,
// soft darkening that the ramp never sees. We copy its lighting chunk and change that line to store the
// raw shadow (intensity forced to 1.0) in toonShadow instead, so getGradientIrradiance can step it.
// (So for toon materials, light.shadow.intensity is ignored; use the ramp's shadowLevel instead.)
const SHADOW_LINE = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,';
const LIGHT_INFO = 'getDirectionalLightInfo( directionalLight, directLight );';
const toonLightsBegin = THREE.ShaderChunk.lights_fragment_begin
    .replace(LIGHT_INFO, LIGHT_INFO + '\n\t\ttoonShadow = 1.0; // reset per light (lights without shadows stay lit)')
    .replace(SHADOW_LINE, 'toonShadow = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, 1.0,');
if (!toonLightsBegin.includes('toonShadow = (')) {
    console.warn('toon.js: three.js shadow code changed, toon cast shadows are off (falling back to soft shadows)');
}

// Use like a MeshToonMaterial: toonMaterial({ color: '#2f8f7a' }), toonMaterial({ map: tex }), ...
export function toonMaterial(opts = {}, ramp = defaultRamp) {
    const mat = new THREE.MeshToonMaterial(opts);
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uRamp = ramp.uRamp;   // same objects, so edits to the ramp show up live
        shader.uniforms.uSteps = ramp.uSteps;
        shader.uniforms.uShadowLevel = ramp.uShadowLevel;
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <gradientmap_pars_fragment>', rampShader)
            .replace('#include <lights_fragment_begin>', toonLightsBegin);
    };
    mat.customProgramCacheKey = () => 'soupToonRamp';
    return mat;
}

// ---------------------------------------------------------------------------
// Outlines ("inverted hull")
// ---------------------------------------------------------------------------
// Each mesh gets a child that draws only its back faces, pushed outward on screen by a fixed
// number of pixels. Only the part sticking out past the silhouette is visible, so it reads as
// a drawn outline at any zoom, and it moves/rotates with the mesh because it's a child.

const outlineShared = {
    uWidth: { value: 4.0 },                     // CSS pixels (scaled by the pixel ratio in setOutlineResolution)
    uResolution: { value: new THREE.Vector2(1, 1) },
};
let outlineWidthCss = 3.0;

// call once at startup and on every resize
export function setOutlineResolution(renderer, widthCss = outlineWidthCss) {
    outlineWidthCss = widthCss;
    renderer.getDrawingBufferSize(outlineShared.uResolution.value);
    outlineShared.uWidth.value = widthCss * renderer.getPixelRatio();
}

const outlineVertex = /* glsl */`
uniform float uWidth;
uniform float uWidthScale; // per-material multiplier (addOutlines' scale argument)
uniform vec2 uResolution;
#include <fog_pars_vertex>
void main() {
    vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
    vec4 clip = projectionMatrix * mvPosition;

    // which way the surface faces, in screen pixels
    vec3 viewNormal = normalize( normalMatrix * normal );
    vec2 dir = ( projectionMatrix * vec4( viewNormal, 0.0 ) ).xy * uResolution;
    float len = length( dir );
    if ( len > 1e-6 ) dir /= len;

    // push it out by uWidth pixels (NDC spans 2 units across uResolution pixels; times w undoes the perspective divide)
    clip.xy += dir * uWidth * uWidthScale * 2.0 / uResolution * clip.w;
    gl_Position = clip;
    #include <fog_vertex>
}
`;

const outlineFragment = /* glsl */`
uniform vec3 uColor;
#include <fog_pars_fragment>
void main() {
    gl_FragColor = vec4( uColor, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
}
`;

function newOutlineMaterial(color, scale = 1, silhouette = false) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(color) } }]);
    uniforms.uWidth = outlineShared.uWidth;           // shared, so resizing updates every outline
    uniforms.uResolution = outlineShared.uResolution;
    uniforms.uWidthScale = { value: scale };          // 2 = twice the normal outline width
    return new THREE.ShaderMaterial({
        uniforms, vertexShader: outlineVertex, fragmentShader: outlineFragment,
        side: THREE.BackSide, fog: true,
        depthWrite: !silhouette, // silhouette mode: don't block the meshes drawn after, so they paint over the inner outlines
    });
}

const outlineMaterials = new Map(); // one shared material per color + width (+ silhouette mode)
function outlineMaterial(color, scale = 1, silhouette = false) {
    const key = new THREE.Color(color).getHexString() + '@' + scale + (silhouette ? '#silhouette' : '');
    if (!outlineMaterials.has(key)) outlineMaterials.set(key, newOutlineMaterial(color, scale, silhouette));
    return outlineMaterials.get(key);
}

// Add outlines to every mesh inside `root`.
// color: a color, or a function (mesh) => color to pick per mesh.
// scale: outline width multiplier for these meshes (1 = the normal width set in setOutlineResolution)
export function addOutlines(root, color, scale = 1) {
    const meshes = [];
    root.traverse(o => { if (o.isMesh && !o.userData.isOutline) meshes.push(o); });
    for (const mesh of meshes) {
        const c = typeof color === 'function' ? color(mesh) : color;
        if (c == null) continue; // let the picker skip meshes
        const outline = new THREE.Mesh(mesh.geometry, outlineMaterial(c, scale));
        outline.userData.isOutline = true;
        outline.userData.outlineColor = c; // remembered so setOutlineStyle can restyle it later
        outline.castShadow = outline.receiveShadow = false;
        outline.raycast = () => {}; // invisible to clicks, so raycasts still hit the real mesh
        mesh.add(outline);
    }
}

// Restyle the existing outlines inside `root` (used for inventory items).
// silhouette: true -> only the OUTER outline shows. All of root's outline hulls draw first (renderOrder 2)
// without writing depth, then root's meshes draw on top (renderOrder 3) and cover every inner outline.
// Only the ring sticking out past the whole object's edge survives. (Anything drawn behind it should use
// renderOrder <= 1, like the slot panels, or it would paint over the hulls.)
export function setOutlineStyle(root, { color, scale = 1, silhouette = false } = {}) {
    root.traverse(o => {
        if (o.userData.isOutline) {
            o.material = outlineMaterial(color ?? o.userData.outlineColor, scale, silhouette);
            o.renderOrder = silhouette ? 2 : 0;
        } else if (o.isMesh) {
            o.renderOrder = silhouette ? 3 : 0;
        }
    });
}


window.ramp = defaultRamp; // for live tweaking in the console, e.g. ramp.uRamp.value[0].set('#0a5f8c')

// Give everything inside `root` its OWN outline material (not shared with anything else) and return it,
// so you can animate it: material.uniforms.uColor.value (a THREE.Color) and material.uniforms.uWidthScale.value.
// Same render-order setup as setOutlineStyle. color defaults to the outline color root already has.
export function ownOutline(root, { color, scale = 1, silhouette = true } = {}) {
    if (color == null) root.traverse(o => { if (color == null && o.userData.isOutline) color = o.userData.outlineColor; });
    const material = newOutlineMaterial(color ?? '#000000', scale, silhouette);
    root.traverse(o => {
        if (o.userData.isOutline) {
            o.material = material;
            o.renderOrder = silhouette ? 2 : 0;
            // Smooth the hull's normals, or it splits apart at hard edges (ExtrudeGeometry has flat ones),
            // which shows once the inventory makes the outline thick. Position-only copy -> merge shared corners -> average normals.
            if (!o.userData.smoothHull) {
                const g = new THREE.BufferGeometry();
                g.setAttribute('position', o.geometry.getAttribute('position'));
                if (o.geometry.index) g.setIndex(o.geometry.index);
                o.geometry = mergeVertices(g);
                o.geometry.computeVertexNormals();
                o.userData.smoothHull = true; // only once, even if the item goes back into the inventory
            }
        }
        else if (o.isMesh) o.renderOrder = silhouette ? 3 : 0;
    });
    return material;
}
