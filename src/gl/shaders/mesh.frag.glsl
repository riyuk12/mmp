#version 300 es
precision mediump float;

uniform sampler2D u_atlas;
uniform float     u_alpha;

in  vec2 v_uv;
out vec4 fragColor;

void main() {
  fragColor = texture(u_atlas, v_uv) * u_alpha;
}
