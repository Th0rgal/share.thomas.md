/**
 * Browser WebGPU Group-128 W4A16 INT4 Matrix-Vector & Rolling-KV-Cache Compute Kernel
 * for Live BioGPT-V5.18 Streaming Inference in `share.thomas.md/swimming`.
 */
export const BIOGPT_W4A16_MATVEC_WGSL = /* wgsl */ `
struct Params {
  in_dim: u32,
  out_dim: u32,
  group_size: u32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> x_in: array<f32>;
@group(0) @binding(2) var<storage, read> w_packed_u32: array<u32>; // 8 x int4 weights per u32
@group(0) @binding(3) var<storage, read> scales_f32: array<f32>;
@group(0) @binding(4) var<storage, read_write> y_out: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let row = gid.x;
  if (row >= params.out_dim) { return; }
  var acc: f32 = 0.0;
  let words_per_row = params.in_dim / 8u;
  let base_word = row * words_per_row;
  let base_group = (row * params.in_dim) / params.group_size;

  for (var w: u32 = 0u; w < words_per_row; w = w + 1u) {
    let packed = w_packed_u32[base_word + w];
    let col0 = w * 8u;
    let sc = scales_f32[base_group + (col0 / params.group_size)];
    for (var nib: u32 = 0u; nib < 8u; nib = nib + 1u) {
      let shift = (7u - nib) * 4u;
      let q_u = (packed >> shift) & 0xFu;
      let q_s = f32(i32(q_u) - 8);
      acc = acc + (q_s * sc) * x_in[col0 + nib];
    }
  }
  y_out[row] = acc;
}
`;
