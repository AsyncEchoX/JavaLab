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
    expect(readRecording(JSON.parse(json), new Set([lesson.id]), true).origin).toBe('import')
    const lines = lesson.source.split('\n')
    for (const { origin, events } of [run, modelRun(lesson)]) {
      events.forEach((event, index) => {
        const mode = origin === 'model' ? 'simulation' : 'replay'
        expect(lines[event.line - 1]).toContain('//')
        expect(isCollectionView(event.view, lesson.id)).toBe(true)
        const html = renderToStaticMarkup(createElement(CollectionsView, { lesson, event, index, mode, events }))
        expect(html).toContain('data-collection="' + lesson.id + '"')
        expect(html).toContain('cl-diagram')
        expect(html).not.toContain('NaN')
        const view = event.view
        if (!isCollectionView(view)) throw new Error('快照类型错误')
        const trees = view.type === 'tree' ? [view] : view.type === 'hash' ? view.buckets.filter(b => b.root) : []
        for (const { nodes, root } of trees) {
          const { dots, width, height, rowGap } = layoutTree(nodes, root)
          expect(dots).toHaveLength(nodes.length)
          expect(dots.every(n => n.x > 0 && n.x < width && n.depth * rowGap + 25 < height)).toBe(true)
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

  it('328 像素面板内的十二节点树保留原字号，圆圈互不重叠', () => {
    const json = readFileSync(new URL('../../recordings/hashmap-tree.json', import.meta.url), 'utf-8')
    const run = readRecording(JSON.parse(json), new Set(['hashmap-tree']))
    const view = run.events.find(e => e.vars.size === 12)!.view
    if (!isCollectionView(view, 'hashmap-tree') || view.type !== 'hash') throw new Error('缺少树桶')
    const { nodes, root } = view.buckets[0]
    const { dots, width, height, rowGap } = layoutTree(nodes, root, false, 296)
    expect(dots).toHaveLength(12)
    expect(width).toBeLessThanOrEqual(296)
    expect(height).toBeLessThanOrEqual(201)
    dots.forEach((node, i) => {
      for (const other of dots.slice(i + 1)) {
        expect(Math.hypot(other.x - node.x, rowGap * (other.depth - node.depth))).toBeGreaterThan(42)
      }
    })
  })

  it('坏快照不进入图形绘制，分桶时从真实起始表长计算迁移位置', () => {
    const lesson = collectionsLessons.find(l => l.id === 'hashmap-resize')!
    const events = modelRun(lesson).events
    const index = events.length - 1
    const event = events[index]
    const display = (e: typeof event) => renderToStaticMarkup(createElement(CollectionsView, {
      lesson, event: e, events, index, mode: 'replay',
    }))
    const broken = display({ ...event, view: { type: 'hash', capacity: -1 } })
    expect(broken).toContain('没有可解析的集合快照')
    expect(broken).not.toContain('cl-diagram')
    const html = display({ ...event, vars: { ...event.vars, oldCapacity: '1e999' } })
    expect(html).toContain('迁至桶 9')
    expect(html).not.toContain('Infinity')
  })
})
