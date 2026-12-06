import { LmsAdapter } from './lms.js';
import { AmsAdapter } from './ams.js';
import { ChaoxingAdapter } from './chaoxing.js';
import { DotOjAdapter } from './dotoj.js';

/**
 * Central Platform Registry.
 * Add any future platform adapter instance to this list to automatically enable it
 * across authentication, unified syncing, filtering, and submission UIs.
 */
const adapterInstances = [
  new LmsAdapter(),
  new AmsAdapter(),
  new ChaoxingAdapter(),
  new DotOjAdapter({
    id: 'dotoj-c',
    name: 'C语言 dotOJ',
    shortName: 'dotOJ',
    baseUrl: 'http://114.212.200.233:9036',
    accentColor: '#ea580c',
    courseDisplayName: 'C语言程序设计 (dotOJ)',
    usernameHint: '请输入南京大学学工号',
    description: '南京大学 C 语言作业评判系统 (dotOJ 2.5.6，支持看题、查看通过状态、在线提交代码与实时判题)'
  }),
  new DotOjAdapter({
    id: 'cpl-oj',
    name: 'CPL 2026 · DotOJ',
    shortName: 'CPL OJ',
    baseUrl: 'https://public.oj.cpl.icu',
    accentColor: '#dc2626',
    courseDisplayName: 'CPL 2026 (DotOJ)',
    usernameHint: '请输入 CPL 账号 / 学号',
    description: '南京大学 CPL 2026 C语言编程平台 (DotOJ 2.7.3，支持看题、测试样例、在线提交代码与实时判题)'
  })
];

const adapterMap = new Map(adapterInstances.map((a) => [a.id, a]));

export function getAllAdapters() {
  return adapterInstances;
}

export function getAdapter(platformId) {
  return adapterMap.get(platformId) || null;
}

export function getSsoAdapters() {
  return adapterInstances.filter((a) => a.authType === 'nju-sso');
}
