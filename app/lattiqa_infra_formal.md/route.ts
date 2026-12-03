import { RAW_MARKDOWN } from '../lattiqa_infra_formal/content'

export async function GET() {
  return new Response(RAW_MARKDOWN, {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  })
}
