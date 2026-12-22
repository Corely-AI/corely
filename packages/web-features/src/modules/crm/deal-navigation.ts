import { DEFAULT_DEAL_PIPELINE_ID } from "@corely/contracts";

export function dealRoute(path: string, search: URLSearchParams, pipelineId?: string) {
  const params = new URLSearchParams(search);
  params.delete("stageId");
  if (pipelineId && (pipelineId !== DEFAULT_DEAL_PIPELINE_ID || params.has("pipeline"))) {
    params.set("pipeline", pipelineId);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
