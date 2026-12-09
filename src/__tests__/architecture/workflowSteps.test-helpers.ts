/**
 * Shared readers for `.github/workflows/build.yml`.
 *
 * Several architecture gates assert the same three things about a CI step: it
 * exists, it runs the right command, and it is not softened with
 * `continue-on-error`. The workflow is text, so "a step" is a `- name:`
 * delimited block, and that split had been copied into three gate tests.
 * CODING_STANDARD.md §14 keeps a helper shared by at least three test files in
 * the folder that owns it instead of a fourth copy.
 */
import { expect } from 'vitest'

/** Splits the workflow into `- name:` delimited step blocks. */
function stepBlocks(workflow: string): string[] {
  return workflow.split(/\n(?=\s*- name:)/).filter((block) => block.includes('- name:'))
}

/** The step's name, as written after `- name:`. */
function stepNameOf(block: string): string {
  return /- name: (.+)/.exec(block)?.[1]?.trim() ?? ''
}

/** Every step name in the workflow, in file order. */
export function stepNames(workflow: string): string[] {
  return stepBlocks(workflow).map(stepNameOf).filter(Boolean)
}

/**
 * The block of one step. Fails the test with the step name when the workflow
 * no longer contains it, so a renamed step reads as a missing gate instead of
 * an empty string that every `.toContain` assertion then fails on.
 */
export function requireStepBlock(workflow: string, stepName: string): string {
  const block = stepBlocks(workflow).find((candidate) => candidate.includes(`- name: ${stepName}`))
  expect(block, `workflow step not found: ${stepName}`).toBeDefined()
  return block as string
}

/** Asserts a step exists and is not softened with `continue-on-error`. */
export function expectStepBlocking(workflow: string, stepName: string): void {
  expect(requireStepBlock(workflow, stepName)).not.toContain('continue-on-error')
}
