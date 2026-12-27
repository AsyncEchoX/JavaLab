import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { collectionOptions, collectionsLessons, configuredCollectionSource } from '../src/lessons/collections'
import { isCollectionView } from '../src/lessons/collectionModel'
import { modelRun, readRecording } from '../src/recording'
import { CollectionsView } from '../src/views/CollectionsView'
import { layoutTree } from '../src/views/collectionTree'

describe('集合图形与真实离线记录', () => {
  it.each(collectionsLessons)('$id 的回放和模拟逐帧渲染，行号映射到对应操作', lesson => {
    const json = readFileSync(new URL('../../recordings/' + lesson.id + '.json', import.meta.url), 'utf-8')
    const run = readRecording(JSON.parse(json), new Set([lesson.id]))
    const lines = lesson.source.split('\n')
    for (const { origin, events } of [run, modelRun(lesson)]) {
      events.forEach((event, index) => {
        const mode = origin === 'model' ? 'simulation' : 'replay'
        expect(lines[event.line - 1]).toContain('//')
        expect(isCollectionView(event.view)).toBe(true)
        const html = renderToStaticMarkup(createElement(CollectionsView, { lesson, event, index, mode, events }))
        expect(html).toContain('data-collection="' + lesson.id + '"')
        expect(html).toContain('cl-diagram')
        expect(html).not.toContain('NaN')
        const view = event.view
        if (!isCollectionView(view)) throw new Error('快照类型错误')
        const trees = view.type === 'tree' ? [view] : view.type === 'hash' ? view.buckets.filter(b => b.root) : []
        for (const { nodes, root } of trees) {
          const { dots, width, height } = layoutTree(nodes, root)
          expect(dots).toHaveLength(nodes.length)
          expect(dots.every(n => n.x > 0 && n.x < width && n.depth * 47 + 27 < height)).toBe(true)
          const order = dots.map(n => Number(n.id.replace('K', '')))
          expect(order).toEqual([...order].sort((a, b) => a - b))
        }
      })
    }
  })

  it('集合参数只更新已知声明，保留教学注释和行号', () => {
    for (const lesson of collectionsLessons) {
      for (const { key, min, max } of collectionOptions[lesson.id]) {
        for (const value of [min, max]) {
          const source = configuredCollectionSource(lesson, { [key]: value })
          expect(source).toContain('int ' + key + ' = ' + value + '; //')
          expect(source.split('\n').length).toEqual(lesson.source.split('\n').length)
        }
        for (const value of [min - 1, max + 1, 0.5, '123; return;']) {
          expect(configuredCollectionSource(lesson, { [key]: value })).toBe(lesson.source)
        }
      }
    }
  })

  it('导入文件中的异常树引用不会触发递归循环', () => {
    const graph = layoutTree([{ id: '1', value: '1', left: '1', right: '2', red: false }], '1')
    expect(graph.dots).toHaveLength(1)
  })
})
