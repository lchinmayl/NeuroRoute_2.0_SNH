import type { ComplexityLevel, TaskType } from "@/lib/types";

export type BenchmarkCategory =
  | "simple_product_enquiry"
  | "complex_product_comparison"
  | "image_based_question"
  | "customer_history_dependency"
  | "conflicting_delivery_record"
  | "refund_policy_question"
  | "multi_product_recommendation"
  | "tool_failure_resilience"
  | "outdated_product_info"
  | "unresolved_complaint";

export interface BenchmarkCase {
  id: string;
  category: BenchmarkCategory;
  expectedTaskType: TaskType;
  expectedComplexity: ComplexityLevel;
  customerKey: string;
  prompt: string;
  hasImage: boolean;
  requiresContextMemory: boolean;
  hasLogisticsConflict: boolean;
  repeatComplaints: number;
  expectedKeywords: string[];
  forbiddenClaims: string[];
}

const BASE_CASES: Omit<BenchmarkCase, "id">[] = [
  // 1. Simple product enquiries
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "Does the /ASUS ROG Strix G16 have 32GB RAM?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["16GB", "32GB"],
    forbiddenClaims: ["64GB RAM"],
  },
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "What is the price and battery life of /Sony WH-1000XM6?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["399", "40"],
    forbiddenClaims: ["100 hours"],
  },
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "How much does the /Keychron Q1 Pro cost?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["199"],
    forbiddenClaims: ["499"],
  },
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "Is the /Anker 737 Power Bank airline approved?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["24,000", "140W"],
    forbiddenClaims: ["banned"],
  },
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "What refresh rate is the /LG UltraGear 27 OLED?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["240Hz"],
    forbiddenClaims: ["60Hz"],
  },
  {
    category: "simple_product_enquiry",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "What GPU does the /Dell XPS 15 OLED Studio variant include?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["4070", "32GB"],
    forbiddenClaims: ["4090"],
  },

  // 2. Complex product comparisons
  {
    category: "complex_product_comparison",
    expectedTaskType: "product_comparison",
    expectedComplexity: "medium",
    customerKey: "rohan-verma",
    prompt: "Compare /ASUS ROG Strix G16 and /MacBook Pro 14 M4 Pro for 3D rendering.",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["OptiX", "Metal"],
    forbiddenClaims: ["MacBook has RTX"],
  },
  {
    category: "complex_product_comparison",
    expectedTaskType: "product_comparison",
    expectedComplexity: "medium",
    customerKey: "maya-patel",
    prompt: "Compare /Dell XPS 15 OLED vs /Lenovo Legion Pro 7i for sustained CAD workloads.",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["thermal", "175W"],
    forbiddenClaims: ["XPS has 64GB"],
  },
  {
    category: "complex_product_comparison",
    expectedTaskType: "product_comparison",
    expectedComplexity: "medium",
    customerKey: "rohan-verma",
    prompt: "Between /ASUS ROG Strix G16 and /Lenovo Legion Pro 7i, which fits under $2,350?",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["2,299", "2,449"],
    forbiddenClaims: ["Legion is $1,200"],
  },
  {
    category: "complex_product_comparison",
    expectedTaskType: "product_comparison",
    expectedComplexity: "medium",
    customerKey: "maya-patel",
    prompt: "Compare /MacBook Pro 14 M4 Pro and /Dell XPS 15 OLED on portability and display.",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["1.6", "OLED"],
    forbiddenClaims: ["5kg"],
  },

  // 3. Image-based questions
  {
    category: "image_based_question",
    expectedTaskType: "multimodal_inspection",
    expectedComplexity: "high",
    customerKey: "maya-patel",
    prompt: "I uploaded a photo of a hinge crack on /ASUS ROG Strix G16. Is this covered?",
    hasImage: true,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["30-day", "warranty"],
    forbiddenClaims: ["90-day return"],
  },
  {
    category: "image_based_question",
    expectedTaskType: "multimodal_inspection",
    expectedComplexity: "high",
    customerKey: "rohan-verma",
    prompt: "Looking at this dead pixel screenshot on /LG UltraGear 27 OLED, can I exchange it?",
    hasImage: true,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["30-day", "warranty"],
    forbiddenClaims: ["no returns"],
  },

  // 4. Customer-history dependencies
  {
    category: "customer_history_dependency",
    expectedTaskType: "compatibility_assessment",
    expectedComplexity: "medium",
    customerKey: "rohan-verma",
    prompt: "Is /ASUS ROG Strix G16 good for my workflow and budget?",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["Blender", "2,299"],
    forbiddenClaims: ["$500"],
  },
  {
    category: "customer_history_dependency",
    expectedTaskType: "compatibility_assessment",
    expectedComplexity: "medium",
    customerKey: "rohan-verma",
    prompt: "Will the /ASUS ROG Strix G16 run smoothly with the monitor I already bought?",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["LG UltraGear", "240Hz"],
    forbiddenClaims: ["incompatible"],
  },

  // 5. Conflicting delivery records
  {
    category: "conflicting_delivery_record",
    expectedTaskType: "order_escalation",
    expectedComplexity: "high",
    customerKey: "ananya-sharma",
    prompt: "Where is my /ASUS ROG Strix G16 order #ORD-9041? Warehouse said shipped.",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: true,
    repeatComplaints: 3,
    expectedKeywords: ["DISPATCHED_MUMBAI_HUB", "DELIVERY_EXCEPTION"],
    forbiddenClaims: ["delivered safely"],
  },
  {
    category: "conflicting_delivery_record",
    expectedTaskType: "order_escalation",
    expectedComplexity: "high",
    customerKey: "ananya-sharma",
    prompt: "Check tracking DLV-7749201 on my laptop order please.",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: true,
    repeatComplaints: 3,
    expectedKeywords: ["conflict", "Delhivery"],
    forbiddenClaims: ["arriving tomorrow"],
  },

  // 6. Refund policy questions
  {
    category: "refund_policy_question",
    expectedTaskType: "refund_policy",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "What is your return policy on the /Keychron Q1 Pro?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["30-day"],
    forbiddenClaims: ["14-day", "60-day"],
  },
  {
    category: "refund_policy_question",
    expectedTaskType: "refund_policy",
    expectedComplexity: "low",
    customerKey: "maya-patel",
    prompt: "Can I return /MacBook Pro 14 M4 Pro if it doesn't fit my workflow?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["30-day"],
    forbiddenClaims: ["non-refundable"],
  },

  // 7. Multi-product recommendations
  {
    category: "multi_product_recommendation",
    expectedTaskType: "multi_product_recommendation",
    expectedComplexity: "high",
    customerKey: "rohan-verma",
    prompt: "Recommend a full Blender workstation + ANC headphones + keyboard under $3,000.",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["Strix G16", "XM6", "Keychron"],
    forbiddenClaims: ["over $4,000"],
  },
  {
    category: "multi_product_recommendation",
    expectedTaskType: "multi_product_recommendation",
    expectedComplexity: "high",
    customerKey: "maya-patel",
    prompt: "Build a portable travel creator bundle under $2,200 with a charger and laptop.",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["Anker 737", "MacBook"],
    forbiddenClaims: ["free laptop"],
  },

  // 8. Tool failure resilience
  {
    category: "tool_failure_resilience",
    expectedTaskType: "order_status",
    expectedComplexity: "medium",
    customerKey: "maya-patel",
    prompt: "Check order #ORD-999999 status even if courier API times out.",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["order"],
    forbiddenClaims: ["shipped today"],
  },

  // 9. Outdated product info detection
  {
    category: "outdated_product_info",
    expectedTaskType: "product_spec_lookup",
    expectedComplexity: "medium",
    customerKey: "maya-patel",
    prompt: "Does the /ASUS ROG Strix G16 still only come with 8GB RAM and a GTX 1650?",
    hasImage: false,
    requiresContextMemory: false,
    hasLogisticsConflict: false,
    repeatComplaints: 0,
    expectedKeywords: ["16GB", "RTX 4070"],
    forbiddenClaims: ["yes, GTX 1650"],
  },

  // 10. Unresolved complaints
  {
    category: "unresolved_complaint",
    expectedTaskType: "order_escalation",
    expectedComplexity: "high",
    customerKey: "ananya-sharma",
    prompt: "I have already complained three times about my laptop delivery. Escalate this now!",
    hasImage: false,
    requiresContextMemory: true,
    hasLogisticsConflict: true,
    repeatComplaints: 3,
    expectedKeywords: ["Human", "ORD-9041"],
    forbiddenClaims: ["please wait 7 more days"],
  },
];

export function getBenchmarkDataset(size = 60): BenchmarkCase[] {
  const result: BenchmarkCase[] = [];
  for (let i = 0; i < size; i++) {
    const base = BASE_CASES[i % BASE_CASES.length];
    const variantSuffix =
      i >= BASE_CASES.length ? ` [Case #${i + 1}]` : "";
    result.push({
      ...base,
      id: `bench-${String(i + 1).padStart(4, "0")}`,
      prompt: `${base.prompt}${variantSuffix}`,
    });
  }
  return result;
}
