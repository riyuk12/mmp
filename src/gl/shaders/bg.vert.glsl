#version 300 es
precision highp float;

in vec2 a_position;
in vec2 a_uv;

uniform mat3 u_view;
uniform mat3 u_proj;

out vec2 v_uv;

void main() {
  vec3 viewPos = u_view * vec3(a_position, 1.0);
  gl_Position = vec4((u_proj * viewPos).xy, 0.0, 1.0);
  v_uv = a_uv;
}
