#version 300 es
precision highp float;

in vec2 a_position;
in vec2 a_uv;
in vec4 a_boneIndices;
in vec4 a_boneWeights;

// Bone palette: skinMat[b] = worldCurrent[b] * inverseRest[b]
// For unrigged meshes, bones[0] = identity.
uniform mat3 u_bones[64];
uniform mat3 u_view;
uniform mat3 u_proj;

out vec2 v_uv;

void main() {
  vec3 pos = vec3(a_position, 1.0);

  vec3 skinnedPos =
    a_boneWeights.x * (u_bones[int(a_boneIndices.x)] * pos) +
    a_boneWeights.y * (u_bones[int(a_boneIndices.y)] * pos) +
    a_boneWeights.z * (u_bones[int(a_boneIndices.z)] * pos) +
    a_boneWeights.w * (u_bones[int(a_boneIndices.w)] * pos);

  vec3 viewPos = u_view * skinnedPos;
  vec3 clipPos  = u_proj * viewPos;

  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
  v_uv = a_uv;
}
