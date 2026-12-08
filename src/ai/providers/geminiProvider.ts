import { GoogleGenAI } from '@google/genai';
import {
  AIAnalysisOptions,
  ErrorExplanationOptions,
  ErrorExplanationResult,
  ReviewFinding,
  ReviewResult,
} from '../../types';
import { AIProvider } from './provider';
import { PromptManager } from '../promptManager';
import { ResponseParser } from '../responseParser';
import { Logger } from '../../utils/logger';
import { BRANDING } from '../../constants/branding';

export class GeminiProvider implements AIProvider {
  public readonly id = 'gemini';
  public readonly displayName = 'Google Gemini';

  private client: GoogleGenAI;
  private logger = Logger.getInstance();
  private deprecatedModelFallbackMap = new Map<string, string>();

  constructor(
    private apiKey: string,
    public modelName: string = BRANDING.DEFAULT_GEMINI_MODEL
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  public async isConfigured(): Promise<boolean> {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public updateCredentials(apiKey: string, modelName?: string): void {
    this.apiKey = apiKey;
    if (modelName) {
      this.modelName = this.deprecatedModelFallbackMap.get(modelName) || modelName;
    }
    this.client = new GoogleGenAI({ apiKey });
  }

  /**
   * Extracts a recommended replacement model ID from a Google Gemini 404 deprecation message.
   */
  private extractRecommendedModel(errorMsg: string, failedModel: string): string | null {
    const match = errorMsg.match(/(?:use|to)\s+models\/([a-zA-Z0-9._-]+)/i);
    if (match && match[1] && match[1] !== failedModel) {
      return match[1];
    }
    return null;
  }

  /**
   * Executes a Gemini model operation with automatic 429 exponential backoff and 404 model fallback.
   */
  private async executeWithModelFallback<T>(
    operation: (model: string) => Promise<T>,
    abortSignal?: AbortSignal
  ): Promise<T> {
    const initialModel = this.modelName;
    const queue: string[] = [
      ...new Set([
        this.deprecatedModelFallbackMap.get(initialModel) || initialModel,
        BRANDING.DEFAULT_GEMINI_MODEL,
        ...BRANDING.SUPPORTED_GEMINI_MODELS.map((m) => m.id),
        'gemini-2.5-flash',
        'gemini-2.5-pro',
      ]),
    ].filter(Boolean);

    const attempted = new Set<string>();
    let lastError: any;
    const maxRetries = 1;
    let initialModelRetired = false;

    while (queue.length > 0) {
      const model = queue.shift()!;
      if (attempted.has(model)) {
        continue;
      }
      attempted.add(model);

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const result = await this.executeWithTimeout(() => operation(model), abortSignal);
          if (this.modelName !== model) {
            this.logger.info(`Switched active Gemini model from ${this.modelName} to ${model}`);
            if (initialModelRetired) {
              this.deprecatedModelFallbackMap.set(initialModel, model);
            }
            this.modelName = model;
          }
          return result;
        } catch (err: any) {
          lastError = err;
          const msg = String(err?.message || err);

          // Retry on 429 rate limit or 503 transient high demand with short backoff
          const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
          const isTransientUnavailable =
            msg.includes('503') ||
            msg.includes('UNAVAILABLE') ||
            msg.includes('high demand') ||
            msg.includes('overloaded') ||
            msg.includes('500') ||
            msg.includes('INTERNAL');

          if (attempt < maxRetries && (isRateLimit || isTransientUnavailable) && !abortSignal?.aborted) {
            const delay = Math.pow(2, attempt) * 500;
            this.logger.warn(
              `Gemini transient error (${isRateLimit ? '429' : '503/500'}) on ${model}. Retrying in ${delay}ms...`
            );
            await new Promise((resolve) => setTimeout(resolve, delay));
            continue;
          }

          if (isTransientUnavailable) {
            this.logger.warn(`Model ${model} temporarily unavailable (503). Trying next model candidate...`);
            break;
          }

          if (
            msg.includes('404') ||
            msg.includes('NOT_FOUND') ||
            msg.includes('no longer available') ||
            msg.includes('is not found')
          ) {
            if (model === initialModel) {
              initialModelRetired = true;
            }
            this.logger.warn(`Model ${model} unavailable: ${msg}. Attempting next model candidate...`);
            const recommended = this.extractRecommendedModel(msg, model);
            if (recommended && !attempted.has(recommended)) {
              queue.unshift(recommended);
            }
            break;
          }
          throw err;
        }
      }
    }
    throw lastError;
  }

  /**
   * Helper that executes generateContent with automatic model fallback if a model is deprecated or 404s.
   */
  private async generateContentWithFallback(
    params: { contents: string; systemInstruction?: string; temperature?: number },
    abortSignal?: AbortSignal
  ): Promise<any> {
    return this.executeWithModelFallback(
      (model) =>
        this.client.models.generateContent({
          model,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            temperature: params.temperature ?? 0.2,
          },
        }),
      abortSignal
    );
  }

  /**
   * Run comprehensive code review.
   */
  public async reviewCode(options: AIAnalysisOptions): Promise<ReviewResult> {
    const startTime = Date.now();
    const prompt = PromptManager.buildReviewPrompt(options);
    const systemInstruction = PromptManager.getSystemInstruction(options.learningMode);

    this.logger.info(`Sending review request to Gemini (${this.modelName}), file: ${options.filePath}`);

    try {
      const response = await this.generateContentWithFallback(
        {
          contents: prompt,
          systemInstruction,
          temperature: 0.2,
        },
        options.abortSignal
      );

      const rawText = response.text || '';
      const durationMs = Date.now() - startTime;

      return ResponseParser.parseReviewResponse(
        rawText,
        options.filePath,
        this.displayName,
        this.modelName,
        durationMs
      );
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Explain an error message or stack trace.
   */
  public async explainError(options: ErrorExplanationOptions): Promise<ErrorExplanationResult> {
    const prompt = PromptManager.buildErrorExplanationPrompt(options);
    const systemInstruction = PromptManager.getSystemInstruction(options.learningMode);

    this.logger.info(`Sending error explanation request to Gemini (${this.modelName})`);

    try {
      const response = await this.generateContentWithFallback(
        {
          contents: prompt,
          systemInstruction,
          temperature: 0.3,
        },
        options.abortSignal
      );

      const rawText = response.text || '';
      return ResponseParser.parseErrorExplanation(rawText);
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Generate an automated fix for a specific finding.
   */
  public async generateFix(
    finding: ReviewFinding,
    surroundingCode: string,
    abortSignal?: AbortSignal
  ): Promise<{ replacementCode: string; explanation: string }> {
    const prompt = PromptManager.buildFixPrompt(finding, surroundingCode);

    this.logger.info(`Sending fix generation request to Gemini for ${finding.id}`);

    try {
      const response = await this.generateContentWithFallback(
        {
          contents: prompt,
          systemInstruction: PromptManager.getSystemInstruction(false),
          temperature: 0.1,
        },
        abortSignal
      );

      const rawText = response.text || '';
      return ResponseParser.parseFixResponse(rawText);
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Run focused security audit.
   */
  public async reviewSecurity(options: AIAnalysisOptions): Promise<ReviewResult> {
    const startTime = Date.now();
    const prompt = PromptManager.buildSecurityPrompt(options);

    this.logger.info(`Sending security audit request to Gemini (${this.modelName})`);

    try {
      const response = await this.generateContentWithFallback(
        {
          contents: prompt,
          systemInstruction: PromptManager.getSystemInstruction(options.learningMode),
          temperature: 0.1,
        },
        options.abortSignal
      );

      const rawText = response.text || '';
      const durationMs = Date.now() - startTime;

      return ResponseParser.parseReviewResponse(
        rawText,
        options.filePath,
        this.displayName,
        this.modelName,
        durationMs
      );
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Run focused performance review.
   */
  public async reviewPerformance(options: AIAnalysisOptions): Promise<ReviewResult> {
    const startTime = Date.now();
    const prompt = PromptManager.buildPerformancePrompt(options);

    this.logger.info(`Sending performance analysis request to Gemini (${this.modelName})`);

    try {
      const response = await this.generateContentWithFallback(
        {
          contents: prompt,
          systemInstruction: PromptManager.getSystemInstruction(options.learningMode),
          temperature: 0.2,
        },
        options.abortSignal
      );

      const rawText = response.text || '';
      const durationMs = Date.now() - startTime;

      return ResponseParser.parseReviewResponse(
        rawText,
        options.filePath,
        this.displayName,
        this.modelName,
        durationMs
      );
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Wraps SDK request with cancellation support.
   */
  private async executeWithTimeout<T>(
    operation: () => Promise<T>,
    abortSignal?: AbortSignal
  ): Promise<T> {
    if (abortSignal?.aborted) {
      throw new Error('Request was cancelled by the user.');
    }

    let abortHandler: (() => void) | undefined;
    const abortPromise = new Promise<never>((_, reject) => {
      if (abortSignal) {
        abortHandler = () => {
          const reasonMsg = abortSignal.reason && ((abortSignal.reason as any).message || String(abortSignal.reason));
          if (reasonMsg && !reasonMsg.includes('This operation was aborted')) {
            reject(new Error(reasonMsg));
          } else {
            reject(new Error('Request was cancelled by the user.'));
          }
        };
        abortSignal.addEventListener('abort', abortHandler);
      }
    });

    try {
      return await Promise.race([operation(), abortPromise]);
    } finally {
      if (abortSignal && abortHandler) {
        abortSignal.removeEventListener('abort', abortHandler);
      }
    }
  }

  /**
   * Interactive streaming chat generator with automatic model fallback and rate-limit retries.
   */
  public async streamChat(
    prompt: string,
    onChunk: (chunk: string) => void,
    systemInstruction?: string,
    abortSignal?: AbortSignal
  ): Promise<string> {
    try {
      if (typeof (this.client?.models as any)?.generateContentStream === 'function') {
        return await this.executeWithModelFallback(async (model) => {
          const stream = await (this.client.models as any).generateContentStream({
            model,
            contents: prompt,
            config: {
              systemInstruction,
              temperature: 0.3,
            },
          });

          let fullText = '';
          for await (const chunk of stream) {
            if (abortSignal?.aborted) {
              throw new Error('Request was cancelled by the user.');
            }
            const text = chunk.text || '';
            if (text) {
              fullText += text;
              onChunk(text);
            }
          }
          return fullText;
        }, abortSignal);
      } else {
        const res = await this.generateContentWithFallback({ contents: prompt, systemInstruction }, abortSignal);
        const text = res.text || '';
        onChunk(text);
        return text;
      }
    } catch (err: any) {
      this.handleApiError(err);
      throw err;
    }
  }

  /**
   * Approximate token count calculation (~4 characters per token).
   */
  public estimateTokens(text: string): number {
    if (!text) return 0;
    return Math.ceil(text.length / 4);
  }

  /**
   * Translates common Gemini/HTTP errors into human-readable developer explanations.
   */
  private handleApiError(err: any): void {
    const message = String(err?.message || err);
    this.logger.error('Gemini API Error:', message);

    if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED') || message.includes('quota')) {
      throw new Error(
        `Fixora AI: Google Gemini rate limit or quota exceeded (${BRANDING.PRODUCT_NAME}). Please wait a minute before sending another request.`
      );
    }

    if (message.includes('API_KEY_INVALID') || message.includes('403') || message.includes('401')) {
      throw new Error(
        `Fixora AI: Invalid Google Gemini API Key (${BRANDING.PRODUCT_NAME}). Use "${BRANDING.PRODUCT_NAME}: Configure Gemini API Key" to update your key.`
      );
    }

    if (message.includes('ECONNREFUSED') || message.includes('ENOTFOUND') || message.includes('ETIMEDOUT')) {
      throw new Error(
        `Fixora AI: Network connection error (${BRANDING.PRODUCT_NAME}). Please verify your internet connection.`
      );
    }

    if (message.includes('404') || message.includes('NOT_FOUND') || message.includes('no longer available')) {
      throw new Error(
        `Fixora AI: Selected Gemini model "${this.modelName}" is unavailable or deprecated (${BRANDING.PRODUCT_NAME}). Use "${BRANDING.PRODUCT_NAME}: Select AI Model" to pick a supported model such as ${BRANDING.DEFAULT_GEMINI_MODEL}.`
      );
    }

    if (
      message.includes('503') ||
      message.includes('UNAVAILABLE') ||
      message.includes('high demand') ||
      message.includes('overloaded')
    ) {
      throw new Error(
        `Google Gemini is temporarily experiencing high demand (503 Unavailable). Please retry in a few seconds, or switch models / Local Ollama via the model pill.`
      );
    }
  }
}
