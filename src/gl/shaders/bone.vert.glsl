#version 300 es
precision highp float;

in vec2 a_position;

uniform mat3 u_view;
uniform mat3 u_proj;

void main() {
  vec3 pos = vec3(a_position, 1.0);
  vec3 viewPos = u_view * pos;
  vec3 clipPos  = u_proj * viewPos;
  gl_Position = vec4(clipPos.xy, 0.0, 1.0);
  gl_PointSize = 6.0;
}
