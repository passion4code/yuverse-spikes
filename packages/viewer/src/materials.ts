// StandardMaterial plugins for the stylized look: three-band toon lighting and inverted-hull outlines.
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import type { Scene } from '@babylonjs/core/scene.js';
import type { Material } from '@babylonjs/core/Materials/material.js';

const GLSL = 0; // ShaderLanguage.GLSL; the spike runs on WebGL 2 only

class ToonPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'Toon', 200, { TOON: false });
    this._enable(true);
  }
  override getClassName() {
    return 'ToonPlugin';
  }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.TOON = true;
  }
  override getCustomCode(shaderType: string, language?: number) {
    if (shaderType !== 'fragment' || (language ?? GLSL) !== GLSL) return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        vec3 toonRamp(vec3 d) {
          float l = max(max(d.r, d.g), d.b);
          float q = l < 0.55 ? 0.5 : (l < 0.85 ? 0.75 : 1.0);
          return d * (q / max(l, 0.001));
        }`,
      // Quantise the summed light just before it's applied.
      '!vec3 finalDiffuse=': 'diffuseBase=toonRamp(diffuseBase);vec3 finalDiffuse=',
    };
  }
}

class OutlinePlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'Outline', 200, { OUTLINEHULL: false });
    this._enable(true);
  }
  override getClassName() {
    return 'OutlinePlugin';
  }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.OUTLINEHULL = true;
  }
  override getCustomCode(shaderType: string, language?: number) {
    if (shaderType !== 'vertex' || (language ?? GLSL) !== GLSL) return null;
    return { CUSTOM_VERTEX_UPDATE_POSITION: 'positionUpdated += normalize(normalUpdated) * 0.035;' };
  }
}

export function toonMaterial(name: string, scene: Scene, color = Color3.White()): StandardMaterial {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = color;
  m.specularColor = Color3.Black();
  new ToonPlugin(m);
  return m;
}

export function outlineMaterial(scene: Scene, color: Color3): StandardMaterial {
  const m = new StandardMaterial('outline', scene);
  // Lighting stays on so the shader keeps normals for the hull push; black diffuse leaves only the emissive colour.
  m.emissiveColor = color;
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  m.cullBackFaces = false; // cull front faces: the inverted hull
  new OutlinePlugin(m);
  return m;
}
