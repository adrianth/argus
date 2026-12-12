import { describe, expect, it } from 'vitest'
import { YAML_MESSAGE_TYPE, parseYamlMessage } from './messageLoader'

describe('parseYamlMessage', () => {
  it('extracts yaml and file name from a matching message', () => {
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', fileName: 'arch.yaml' })).toEqual({
      fileName: 'arch.yaml',
      yaml: 'name: x',
    })
  })

  it('falls back to a default file name when none is given', () => {
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x' })?.fileName).toBe('message.yaml')
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', fileName: '  ' })?.fileName).toBe('message.yaml')
  })

  it('ignores messages with other types, non-objects, or missing/blank yaml', () => {
    expect(parseYamlMessage({ type: 'other', yaml: 'name: x' })).toBeNull()
    expect(parseYamlMessage('name: x')).toBeNull()
    expect(parseYamlMessage(null)).toBeNull()
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE })).toBeNull()
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: '   ' })).toBeNull()
  })
})
