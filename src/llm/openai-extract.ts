import type OpenAI from 'openai';
import type { ExtractParams } from './llm-provider.interface';

type Completion = OpenAI.Chat.Completions.ChatCompletion;

/**
 * The three structured-output methods, as OpenAI Chat Completions request
 * fields. Same model, same prompt — only HOW we ask for JSON changes.
 */
export function extractRequestFields(params: ExtractParams) {
  const { method, schema } = params;
  switch (method) {
    case 'json_mode':
      // Guarantees syntactically valid JSON — NOT that it matches our schema.
      // The schema is described in the prompt (see extract/prompts.ts).
      return { response_format: { type: 'json_object' as const } };
    case 'json_schema':
      // Constrained decoding: the API only lets the model emit tokens that
      // keep the output valid against the schema. strict: true = enforce it.
      return {
        response_format: {
          type: 'json_schema' as const,
          json_schema: { name: schema.name, schema: schema.jsonSchema, strict: true },
        },
      };
    case 'tool_call': {
      // The model "calls" save_invoice(args); the ARGUMENTS are our JSON.
      // tool_choice forces this one tool, so it can't answer in prose.
      const name = `save_${schema.name}`;
      return {
        tools: [
          {
            type: 'function' as const,
            function: { name, description: schema.description, parameters: schema.jsonSchema },
          },
        ],
        tool_choice: { type: 'function' as const, function: { name } },
      };
    }
  }
}

/** Where the JSON text lives in the response depends on the method. */
export function readExtractedJson(params: ExtractParams, res: Completion): string {
  const message = res.choices[0]?.message;
  if (params.method === 'tool_call') {
    const call = message?.tool_calls?.find((c) => c.type === 'function');
    return call?.type === 'function' ? call.function.arguments : '';
  }
  return message?.content ?? '';
}
