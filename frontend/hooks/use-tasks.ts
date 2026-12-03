export interface TaskRecord {
  taskId:               string;
  description:          string;
  agentsHired:          string[];
  txHashes:             string[];
  casperExplorerLinks?: string[];
  onChain?:             boolean;
  report?:              string;
  research?:            string;
  riskAnalysis?:        string;
  coding?:              string;
  design?:              string;
  audit?:               string;
  customOutputs?:       Record<string, string>;
  status:               "completed" | "running" | "error";
  createdAt:            number;
}
