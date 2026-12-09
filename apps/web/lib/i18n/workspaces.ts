import type {
 Translator } from "@/lib/i18n";

export const workspacesMessages: Record<string, readonly [string, string]> = {
  "Получено кадров за интервал": ["Frames received in interval", "该时段接收的帧数"],
  "Декодировано кадров за интервал": ["Frames decoded in interval", "该时段解码的帧数"],
  "Доступная скорость отправки, кбит/с": ["Available outbound bandwidth, kbit/s", "可用发送带宽，kbit/s"],
  "Пакетов отправлено LiveKit между отчётами": ["Packets sent by LiveKit between reports", "两次报告之间 LiveKit 发送的数据包数"],
  "Байтов отправлено LiveKit между отчётами": ["Bytes sent by LiveKit between reports", "两次报告之间 LiveKit 发送的字节数"],
  "График нагрузки узла доступен администратору платформы.": ["Node load history is available to the platform administrator.", "平台管理员可查看节点负载历史。"],
  "За этот период нет доступных измерений нагрузки узла.": ["No node load measurements are available for this period.", "此时段没有可用的节点负载数据。"],
  "Замеров нагрузки узла: {samples}. Интервалов CPU от {threshold}% длительностью от {seconds} с: {count}.": ["Node load samples: {samples}. Intervals at or above {threshold}% CPU for at least {seconds} s: {count}.", "节点负载样本数：{samples}。CPU 使用率达到 {threshold}% 且持续至少 {seconds} 秒的时段数：{count}。"],
  "В {time} одновременно наблюдалась высокая нагрузка узла (до {peak}% CPU). Проверьте процессы узла за этот интервал.": ["Node load was also high at {time} (up to {peak}% CPU). Check node processes during that interval.", "在 {time} 节点负载也很高（CPU 最高 {peak}%）。请检查该时段节点的进程。"],
  "Кодирование ограничено процессором": ["CPU-limited encoding", "编码受 CPU 限制"],
  "На отправителе закройте тяжёлые приложения или уменьшите разрешение и частоту кадров.": ["Close resource-intensive apps on the sender, or reduce the video resolution and frame rate.", "请在发送端关闭占用资源较多的应用，或降低视频分辨率和帧率。"],
  "Кодировщик ограничен пропускной способностью": ["Bandwidth-limited encoding", "编码受带宽限制"],
  "Проверьте исходящий канал отправителя. Попробуйте кабель и меньший битрейт.": ["Check the sender’s upload connection. Try Ethernet and a lower bitrate.", "请检查发送端的上行链路，尝试使用有线连接并降低码率。"],
  "Потери от отправителя до медиасервера": ["Packet loss from sender to media server", "从发送端到媒体服务器存在丢包"],
  "Проверьте сеть отправителя и загрузку его исходящего канала. Сравните с другими отправителями в эту же минуту.": ["Check the sender’s network and upload traffic. Compare with other senders during the same minute.", "请检查发送端的网络和上行流量，并与同一分钟内其他发送端的情况比较。"],
  "Приёмник не успевает декодировать видео": ["Receiver cannot decode video fast enough", "接收端视频解码速度不足"],
  "На приёмнике проверьте нагрузку на процессор и видеокарту. Попробуйте меньший видеослой.": ["Check CPU and GPU load on the receiver. Try a lower video quality layer.", "请检查接收端的 CPU 和 GPU 负载，并尝试较低的视频质量层。"],
  "Ухудшение на пути к приёмнику": ["Degradation on the path to the receiver", "通往接收端的链路质量下降"],
  "Проверьте сеть приёмника, Wi-Fi и входящий трафик. Сравните с другим приёмником этого потока.": ["Check the receiver’s network, Wi-Fi and download traffic. Compare with another receiver of the same stream.", "请检查接收端的网络、Wi-Fi 和下行流量，并与接收同一媒体流的另一端比较。"],
  "Один поток ухудшился у нескольких приёмников": ["The same stream degraded at several receivers", "多个接收端的同一媒体流质量下降"],
  "Сопоставьте исходящий поток отправителя и загрузку медиасервера в указанный интервал.": ["Compare the sender’s outbound stream with media server load during this interval.", "请比对该时段发送端的出站媒体流和媒体服务器负载。"],
  "Сторона сбоя не определена": ["Fault location is unknown", "尚未定位故障"],
  "Сравните тот же поток у отправителя и других приёмников. Для анализа выберите все роли и сессии.": ["Compare the same stream at the sender and at other receivers. Include all roles and sessions in the analysis.", "请比较发送端与其他接收端上同一媒体流的情况，并在分析时包含所有角色和会话。"],
  "Потери до сервера, %": ["Packet loss to server, %", "到服务器的丢包率，%"],
  "Джиттер, мс": ["Jitter, ms", "抖动，毫秒"],
  "Отброшено кадров, %": ["Frames dropped, %", "丢帧率，%"],
  "Новых зависаний за интервал": ["New freezes per interval", "每个区间新增卡顿次数"],
  "Замещено аудиосэмплов, %": ["Concealed audio samples, %", "补偿音频样本占比，%"],
  "Приёмников без этого симптома": ["Receivers without this symptom", "未出现此症状的接收端数量"],
  "Затронуто приёмников": ["Affected receivers", "受影响的接收端数量"],
  "Кадров/с": ["Frames/s", "帧/秒"],
  "Отправка, кбит/с": ["Outbound bitrate, kbps", "发送码率，千比特/秒"],
  "Кодирование, мс/кадр": ["Encoding time, ms/frame", "编码耗时，毫秒/帧"],
  "Декодирование, мс/кадр": ["Decoding time, ms/frame", "解码耗时，毫秒/帧"],
  "Зафиксировано измерением": ["Directly measured", "测量已证实"],
  "Вероятная причина": ["Likely cause", "可能原因"],
  "Недостаточно данных": ["Insufficient data", "数据不足"],
  "Сервер уже обрабатывает диагностику. Повторите чуть позже.": ["The server is processing another diagnostic request. Try again shortly.", "服务器正在处理其他诊断请求，请稍后重试。"],
  "Не удалось получить диагностику для выбранного периода.": ["Could not retrieve diagnostics for the selected period.", "无法获取所选时段的诊断数据。"],
  "Диагностика связи": ["Connection diagnostics", "连接诊断"],
  "Сравниваем замеры…": ["Comparing measurements…", "正在比较测量值…"],
  "Разобрать проблемы связи": ["Analyze connection issues", "分析连接问题"],
  "Скачать полную диагностику": ["Download full diagnostics", "下载完整诊断"],
  "Файл NDJSON содержит сохранённые замеры за выбранный период и итог анализа. Последняя строка показывает полноту выгрузки.": ["The NDJSON file contains the stored measurements for the selected period and the analysis results. The final line indicates whether the export is complete.", "NDJSON 文件包含所选时段保存的测量值和分析结果。最后一行标明导出是否完整。"],
  "Фильтры ограничивают сравнение. Чтобы сопоставить отправителя и всех приёмников, выберите все роли, участников и сессии.": ["Filters limit the comparison. Select all roles, participants and sessions to compare the sender with all receivers.", "筛选条件会限制比较范围。请选择所有角色、参与者和会话，以比较发送端和所有接收端。"],
  "Замеров: {count}": ["Measurements: {count}", "测量次数：{count}"],
  "Часть истории или сравнений недоступна. Подробности есть в конце выгрузки.": ["Some history or comparisons are unavailable. See the end of the export for details.", "部分历史记录或比较结果不可用，详情见导出文件末尾。"],
  "LiveKit подтвердил состояние публикаций. Сетевые потери оцениваются по отчётам WebRTC.": ["LiveKit confirmed the track publication state. Packet loss is assessed using WebRTC reports.", "LiveKit 已确认轨道的发布状态。丢包情况根据 WebRTC 报告评估。"],
  "За этот период нет доступных снимков публикаций LiveKit.": ["No LiveKit publication snapshots are available for this period.", "此时段没有可用的 LiveKit 轨道发布快照。"],
  "В доступных измерениях признаки сбоя не выявлены.": ["The available measurements show no signs of a fault.", "可用测量数据中没有发现故障迹象。"],
  "Недостаточно сопоставимых измерений для диагноза.": ["There are too few comparable measurements to determine the cause.", "可比较的测量数据不足，无法判断原因。"],
  "Приёмники": ["Receivers", "接收端"],
  "Шумоподавление и эхо": ["Noise & echo suppression", "降噪与回声消除"],
  "Включено — подавляет фоновый шум и эхо.": ["On — reduces background noise and echo.", "已开启 — 抑制背景噪音和回声。"],
  "Выключено — оригинальный звук. Используйте наушники.": ["Off — original sound. Use headphones.", "已关闭 — 原始声音。请使用耳机。"],
  "Памятка о качестве сети": ["Network quality guide", "网络质量说明"],
  "Памятка о качестве сети: {name}": ["Network quality guide: {name}", "网络质量说明：{name}"],
  "Приём: свежесть 6 с. Отправка: обратная связь сервера до 12 с; при её отсутствии — нет данных.": ["Reception expires after 6 seconds. Upload uses server feedback up to 12 seconds old; missing feedback means no data.", "接收数据在 6 秒后过期。上传使用最近 12 秒内的服务器反馈；缺少反馈时显示暂无数据。"],
  "Кастер → сервер": ["Caster → server", "主播 → 服务器"],
  "Сервер → студия": ["Server → studio", "服务器 → 演播室"],
  "Оценка учитывает худший свежий участок. Хорошая — только при свежих данных обоих участков.": ["The grade reflects the worst fresh leg. Good requires fresh data for both legs.", "等级取最新链路中最差的一项。只有两段链路都有最新数据时，才会显示良好。"],
  "Качество сети": ["Network quality", "网络质量"],
  "Срабатывает худший из трёх показателей.": ["The worst of the three measurements determines the grade.", "以三项指标中最差的一项确定等级。"],
  "Потери < 1% · джиттер ≤ 30 мс · RTT ≤ 150 мс": ["Loss < 1% · jitter ≤ 30 ms · RTT ≤ 150 ms", "丢包率 < 1% · 抖动 ≤ 30 毫秒 · RTT ≤ 150 毫秒"],
  "Потери 1–<5% · джиттер >30–60 мс · RTT >150–300 мс": ["Loss 1–<5% · jitter >30–60 ms · RTT >150–300 ms", "丢包率 1–<5% · 抖动 >30–60 毫秒 · RTT >150–300 毫秒"],
  "Потери ≥ 5% · джиттер > 60 мс · RTT > 300 мс": ["Loss ≥ 5% · jitter > 60 ms · RTT > 300 ms", "丢包率 ≥ 5% · 抖动 > 60 毫秒 · RTT > 300 毫秒"],
  "Оценка — за последние 10 секунд, замер каждые 2 секунды. История потерь хранится отдельно; это не скорость интернета.": ["The grade covers the last 10 seconds, sampled every 2 seconds. Loss history is kept separately; this is not your internet speed.", "等级根据最近 10 秒的数据评定，每 2 秒采样一次。丢包历史单独保存，不代表网速。"],
  "За сессию участника": ["Participant session total", "参与者会话累计"],
  "Потери за 10 секунд": ["Loss over 10 seconds", "10 秒内丢包"],
  "{loss} пак.": ["{loss} packets", "{loss} 个包"],
  "Текущий замер": ["Current measurement", "当前测量"],
  "Видео OBS/vMix": ["OBS/vMix video", "OBS/vMix 视频"],
  "Аудио OBS/vMix": ["OBS/vMix audio", "OBS/vMix 音频"],
  "Приём камеры на выходе OBS/vMix. Для нескольких выходов показан диапазон. Прочерк — нет свежего замера.": ["Camera bitrate received by OBS/vMix. Multiple outputs show a range. A dash means no recent measurement.", "OBS/vMix 接收的摄像头码率。多个输出显示范围，横线表示没有近期数据。"],
  "Приём микрофона на выходе OBS/vMix. Для нескольких выходов показан диапазон. Прочерк — нет свежего замера.": ["Microphone bitrate received by OBS/vMix. Multiple outputs show a range. A dash means no recent measurement.", "OBS/vMix 接收的麦克风码率。多个输出显示范围，横线表示没有近期数据。"],
  "Приём видео": ["Video receive", "视频接收"],
  "Приём аудио": ["Audio receive", "音频接收"],
  "Статистика соединения": ["Connection statistics", "连接统计"],
  "Нет данных": ["No data", "暂无数据"],
  "Нет свежего замера соединения": ["No recent connection measurement", "暂无最新连接测量数据"],
  "Потери: {loss}; джиттер: {jitter}; RTT: {rtt}": ["Loss: {loss}; jitter: {jitter}; RTT: {rtt}", "丢包：{loss}；抖动：{jitter}；RTT：{rtt}"],
  "Измеренный приём камеры этой студией; без аудио": ["Measured camera bitrate received by this studio; excludes audio", "此演播室接收的实测摄像头码率，不含音频"],
  "Измеренный приём микрофона этой студией; без видео": ["Measured microphone bitrate received by this studio; excludes video", "此演播室接收的实测麦克风码率，不含视频"],
  "Устройства": ["Devices", "设备"],
  "Устройства студии": ["Studio devices", "演播室设备"],
  "Пригласить": ["Invite", "邀请"],
  "Только студия": ["Studio only", "仅演播室"],
  "Общий просмотр": ["Shared view", "全体画面"],
  "Гости видят только студию": ["Guests see only the studio", "来宾仅能看到演播室"],
  "Гости видят студию и участников": ["Guests see the studio and participants", "来宾可看到演播室和其他参与者"],
  "Камеры и звук": ["Cameras and audio", "摄像头与音频"],
  "Шумоподавление и защита от эха": ["Noise suppression and echo cancellation", "降噪与回声消除"],
  "Шумоподавление и защита от эха включены.": ["Noise suppression and echo cancellation are on.", "降噪与回声消除已开启。"],
  "Применяем обработку микрофона…": ["Applying microphone processing…", "正在应用麦克风处理…"],
  "Браузер не подтвердил обработку микрофона.": ["The browser did not confirm microphone processing.", "浏览器未确认麦克风处理状态。"],
  "Браузер не подтвердил включение эхоподавления для этого микрофона.": ["The browser did not confirm echo cancellation for this microphone.", "浏览器未确认此麦克风已开启回声消除。"],
  "Оригинальный звук. Используйте наушники, чтобы избежать эха.": ["Original sound. Use headphones to avoid echo.", "原始声音。请使用耳机以避免回声。"],
  "Диагностика студии → JSON": ["Studio diagnostics → JSON", "演播室诊断 → JSON"],
  "Диагностика видео → JSON": ["Video diagnostics → JSON", "视频诊断 → JSON"],
  "Диагностика видео содержит историю отправки и приёма в выбранных фильтрах, без записи видео. Это журнал CastLink, а не внутренний дамп Chrome. Новые счётчики кадров и зависаний появляются после обновления клиентов; отсутствующие значения означают нет данных. Для сравнения студии и кастеров выберите всех участников.": ["Video diagnostics contains send and receive history matching the selected filters, without recording video. This is a CastLink log, not Chrome’s internal dump. New frame and freeze counters appear after clients update; missing values mean no data. Select all participants to compare studio and caster streams.", "视频诊断包含所选筛选条件下的发送和接收历史，不录制视频。这是 CastLink 日志，并非 Chrome 内部转储。客户端更新后才会提供新的帧和卡顿计数；缺失值表示暂无数据。请选择所有参与者以比较演播室和主播的视频流。"],
  "Выгружена часть диагностики видео: {count} замеров. Выберите более короткий период или отдельную сессию для полной выгрузки.": ["Partial video diagnostics exported: {count} samples. Choose a shorter period or a single session for a complete export.", "已导出部分视频诊断：{count} 个采样。请选择更短时段或单个会话以完整导出。"],
  "Диагностика видео выгружена: {count} замеров за выбранный период и фильтры.": ["Video diagnostics exported: {count} samples for the selected period and filters.", "已导出视频诊断：符合所选时段及筛选条件的 {count} 个采样。"],
  "Не удалось выгрузить диагностику видео. Повторите после обновления статистики.": ["Could not export video diagnostics. Refresh statistics and try again.", "无法导出视频诊断。请刷新统计后重试。"],
  "Сервер вернул некорректную страницу диагностики видео.": ["The server returned an invalid video diagnostics page.", "服务器返回的视频诊断页面无效。"],
  "Сервер не продолжил диагностику видео.": ["The server did not advance video diagnostics pagination.", "服务器未继续返回视频诊断分页。"],
  "Журнал этой вкладки → JSON": ["This tab’s log → JSON", "此标签页日志 → JSON"],
  "Диагностика студии": ["Studio diagnostics", "演播室诊断"],
  "Последние замеры студии": ["Latest studio samples", "演播室最新采样"],
  "Последний замер каждой студии в выбранных фильтрах. Нет свежих замеров — состояние могло измениться. Неподдерживаемые метрики отмечены прочерком.": ["Latest sample for each studio matching the selected filters. Without recent samples, its state may have changed. Unsupported metrics show a dash.", "显示符合筛选条件的各演播室最新采样。缺少近期采样时，状态可能已改变。不支持的指标以破折号表示。"],
  "В выбранной выборке нет соединений студии.": ["No studio connections match this selection.", "当前筛选中没有演播室连接。"],
  "Участник / последний замер": ["Participant / latest sample", "参与者 / 最新采样"],
  "Браузер / среда": ["Browser / environment", "浏览器 / 环境"],
  "Видимость вкладки": ["Tab visibility", "标签页可见性"],
  "Задержка цикла / максимум, мс": ["Event loop delay / maximum, ms", "事件循环延迟 / 最大值，毫秒"],
  "Долгие задачи / максимум, мс": ["Long tasks / maximum, ms", "长任务 / 最长时长，毫秒"],
  "Память / лимит, МиБ": ["Memory / limit, MiB", "内存 / 限制，MiB"],
  "Ошибки / отклонённые Promise": ["Errors / rejected promises", "错误 / Promise 拒绝"],
  "События вкладки": ["Tab events", "标签页事件"],
  "Клиент не передал диагностику студии.": ["The client did not send studio diagnostics.", "客户端未发送演播室诊断。"],
  "Видима": ["Visible", "可见"],
  "Скрыта": ["Hidden", "已隐藏"],
  "Выгружена часть диагностики студии: {count} замеров. Выберите более короткий период или отдельную сессию для полной выгрузки.": ["Partial studio diagnostics exported: {count} samples. Choose a shorter period or a single session for a complete export.", "已导出演播室的部分诊断：{count} 个采样。请选择更短时段或单个会话以完整导出。"],
  "Диагностика студии выгружена: {count} замеров за выбранный период и фильтры.": ["Studio diagnostics exported: {count} samples for the selected period and filters.", "已导出演播室诊断：符合所选时段及筛选条件的 {count} 个采样。"],
  "Журнал этой вкладки сохранён.": ["This tab’s log was saved.", "已保存此标签页日志。"],
  "Не удалось сохранить журнал этой вкладки.": ["Could not save this tab’s log.", "无法保存此标签页日志。"],
  "H.265 (HEVC) — недоступен": ["H.265 (HEVC) — unavailable", "H.265 (HEVC) — 不可用"],
  "Включено": ["On", "已开启"],
  "Выключено": ["Off", "已关闭"],
  "Настройки микрофона": ["Microphone settings", "麦克风设置"],
  "Настройки камеры": ["Camera settings", "摄像头设置"],
  "Сила размытия": ["Blur strength", "模糊强度"],
  "Не удалось обработать презентацию.": ["Could not process the presentation.","无法处理演示文稿。"],
  "Презентация слишком сложна для конвертации на сервере. Сохраните её в PDF.": ["The presentation is too complex for server conversion. Save it as PDF.","演示文稿过于复杂，服务器无法转换。请另存为 PDF。"],
  "PDF после конвертации превышает 1,5 ГБ. Уменьшите презентацию.": ["The converted PDF exceeds 1.5 GB. Reduce the presentation size.","转换后的 PDF 超过 1.5 GB。请缩小演示文稿。"],
  "Дополнительные действия": ["Additional actions", "更多操作"],
  "Не удалось прочитать файл PPTX. Выберите файл повторно.": ["Could not read the PPTX file. Select it again.","无法读取 PPTX 文件。请重新选择。"],
  "PDF/PPTX должен быть не больше 1,5 ГБ.": ["PDF/PPTX must be no larger than 1.5 GB.","PDF/PPTX 文件不能超过 1.5 GB。"],
  "Выберите PDF или PPTX размером не более 1,5 ГБ.": ["Choose a PDF or PPTX no larger than 1.5 GB.","请选择不超过 1.5 GB 的 PDF 或 PPTX 文件。"],
  "Загрузка файла заняла слишком много времени.": ["File upload took too long. Please retry.","文件上传超时。请重试。"],
  "Загрузка файла отменена.": ["File upload cancelled.","已取消文件上传。"],
  "Недостаточно временного места для презентации. Освободите место на сервере и повторите.": ["Not enough temporary storage for this presentation. Free server space and retry.","演示文稿的临时存储空间不足。请释放服务器空间后重试。"],
  "Презентация превышает допустимый распакованный размер (3 ГБ) или число файлов.": ["The presentation exceeds the expanded size limit (3 GB) or file count limit.","演示文稿超过解压大小限制（3 GB）或文件数量限制。"],
  "PPTX защищён паролем. Снимите защиту или сохраните презентацию в PDF.": ["This PPTX is password protected. Remove the password or save it as PDF.","PPTX 受密码保护。请移除密码或另存为 PDF。"],
  "Не удалось прочитать PPTX. Проверьте файл или сохраните презентацию в PDF.": ["Could not read this PPTX. Check the file or save it as PDF.","无法读取 PPTX。请检查文件或另存为 PDF。"],
  "Не удалось получить корректный PDF от конвертера. Повторите попытку.": ["The converter returned an invalid PDF. Please retry.","转换器返回的 PDF 无效。请重试。"],
  "Не удалось загрузить презентацию. Проверьте соединение и повторите.": ["Could not upload the presentation. Check your connection and retry.","无法上传演示文稿。请检查连接后重试。"],
  "Не удалось загрузить презентацию. Повторите попытку.": ["Could not upload the presentation. Please retry.","无法上传演示文稿。请重试。"],
  "Скрыть свой предпросмотр": ["Hide self preview", "隐藏自己的预览"],
  "Показать свой предпросмотр": ["Show self preview", "显示自己的预览"],
  "Предпросмотр только для вас": ["Preview only for you", "仅自己可见的预览"],
  "Небезопасный или неподдерживаемый PPTX. Сохраните презентацию в PDF.": ["This PPTX contains unsupported content. Save the presentation as PDF.", "此 PPTX 包含不支持的内容。请将演示文稿另存为 PDF。"],
  "Не удалось прочитать загруженный файл PPTX. Повторите загрузку.": ["Could not read the uploaded PPTX file. Try uploading it again.", "无法读取上传的 PPTX 文件。请重新上传。"],
  "PPTX должен быть не больше 25 МБ.": ["PPTX must be no larger than 25 MB.", "PPTX 文件不能超过 25 MB。"],
  "Загрузка PPTX заняла слишком много времени.": ["PPTX upload took too long.", "PPTX 上传耗时过长。"],
  "Конвертер PPTX временно недоступен. Сохраните презентацию в PDF.": ["PPTX conversion is temporarily unavailable. Save the presentation as PDF.", "PPTX 转换暂时不可用。请将演示文稿另存为 PDF。"],
  "Конвертация PPTX заняла слишком много времени. Сохраните презентацию в PDF.": ["PPTX conversion took too long. Save the presentation as PDF.", "PPTX 转换耗时过长。请将演示文稿另存为 PDF。"],
  "Не удалось преобразовать PPTX. Сохраните презентацию в PDF.": ["Could not convert PPTX. Save the presentation as PDF.", "无法转换 PPTX。请将演示文稿另存为 PDF。"],
  "Не удалось создать PDF допустимого размера.": ["Could not create a PDF within the size limit.", "无法生成符合大小限制的 PDF。"],
  "Не удалось создать PDF.": ["Could not create the PDF.", "无法生成 PDF。"],
  "Конвертер занят. Повторите попытку через несколько секунд.": ["The converter is busy. Try again in a few seconds.", "转换器正忙，请稍后重试。"],
  "Нет доступа к презентации.": ["Presentation access denied. Rejoin the room and try again.", "无权访问演示文稿。请重新加入房间后重试。"],

  "Гость не подтвердил параметры захвата камеры": ["The guest did not confirm camera capture settings", "嘉宾未确认摄像头采集设置"],
  "Применить": ["Apply", "应用"],
  "Параметры камеры": ["Camera settings","摄像头设置"],
  "Режим разрешения и FPS": ["Resolution and frame rate mode","分辨率与帧率模式"],
  "Режим камеры — {name}": ["Camera mode — {name}","摄像头模式 — {name}"],
  "Стандартные значения устройства": ["Device defaults","设备默认值"],
  "Пользовательское": ["Custom","自定义"],
  "Разрешение камеры — {name}": ["Camera resolution — {name}","摄像头分辨率 — {name}"],
  "Частота кадров камеры — {name}": ["Camera frame rate — {name}","摄像头帧率 — {name}"],
  "Наибольшая частота кадров": ["Highest frame rate","最高帧率"],
  "Камера · факт": ["Camera · actual","摄像头 · 实际"],
  "{width} × {height} · {fps} FPS": ["{width} × {height} · {fps} FPS","{width} × {height} · {fps} FPS"],
  "Браузер гостя не поддерживает управление камерой или вкладка использует прежнюю версию.": ["The guest browser does not support camera controls, or the tab is running an older version.", "嘉宾浏览器不支持摄像头控制，或标签页正在使用旧版本。"],
  "Выбор сохранится у гостя и применится при включении камеры.": ["The selection will be saved for the guest and applied when the camera is enabled.","选择将保存至嘉宾端，并在开启摄像头时应用。"],
  "Камера может выбрать ближайшие поддерживаемые значения. Фактические параметры показаны выше.": ["The camera may use the closest supported values. Actual settings are shown above.","摄像头可能采用最接近的支持值。实际参数显示在上方。"],
  "Формат и поведение камеры": ["Camera format and behavior","摄像头格式与行为"],
  "Формат видео": ["Video format","视频格式"],
  "Автоматически · браузер": ["Automatic · browser","自动 · 浏览器"],
  "Цветовое пространство": ["Color space","色彩空间"],
  "По умолчанию · браузер": ["Default · browser","默认 · 浏览器"],
  "YUY2, MJPEG и цветовое пространство настраиваются в драйвере камеры или OBS. Браузер не предоставляет эти настройки.": ["YUY2, MJPEG and color space are configured in the camera driver or OBS. The browser does not expose these settings.","YUY2、MJPEG 和色彩空间需在摄像头驱动或 OBS 中设置。浏览器不提供这些设置。"],
  "Сворачивание карточки сохраняет передачу гостя. Камера выключается отдельной кнопкой управления видео.": ["Collapsing the card keeps the guest transmitting. Use the separate video control to turn off the camera.","收起卡片不会中断嘉宾传输。请使用单独的视频控制按钮关闭摄像头。"],
  "Звук и передача": ["Audio and transmission","音频与传输"],
  "Устройства гостя": ["Guest devices","嘉宾设备"],
  "Браузер гостя не поддерживает настройки захвата камеры": ["The guest browser does not support camera capture settings","嘉宾浏览器不支持摄像头采集设置"],
  "Браузер не сообщает максимальную частоту кадров камеры": ["The browser does not report the camera's maximum frame rate","浏览器未提供摄像头最高帧率"],
  "Браузер не подтвердил фактические параметры камеры": ["The browser did not confirm the actual camera settings","浏览器未确认摄像头实际参数"],
  "Не удалось применить параметры захвата камеры": ["Could not apply camera capture settings","无法应用摄像头采集设置"],
  "Смена параметров камеры отменена из-за переподключения": ["Camera settings change was cancelled due to reconnection","由于重新连接，摄像头设置变更已取消"],
  "Очистить чат": ["Clear chat", "清空聊天"],
  "Очистить чат у всех?": ["Clear chat for everyone?", "为所有人清空聊天？"],
  "Удалить все сообщения у всех участников, включая кастеров, и из сохранённой истории? Отменить это действие нельзя.": ["Delete all messages for everyone, including casters, and from saved history? This cannot be undone.", "删除所有参与者（包括嘉宾）的全部消息及保存的历史记录？此操作无法撤销。"],
  "Очистить у всех": ["Clear for everyone", "为所有人清空"],
  "Очищаем…": ["Clearing…", "正在清空…"],
  "Не удалось очистить чат. Попробуйте ещё раз.": ["Could not clear chat. Please try again.", "无法清空聊天，请重试。"],
  "Чат очищен у всех участников.": ["Chat cleared for everyone.", "已为所有参与者清空聊天。"],
  "ОСТАНОВИТЬ ДЕМОНСТРАЦИЮ": ["STOP SHARING", "停止共享"],
  "Останавливаем…": ["Stopping…", "正在停止…"],
  "Показать панель остановки": ["Show stop-sharing panel", "显示停止共享面板"],
  "Панель остановки демонстрации": ["Stop-sharing panel", "停止共享面板"],
  "Если панель не открылась автоматически, нажмите «Показать панель остановки».": ["If the panel did not open automatically, click “Show stop-sharing panel”.", "如果面板未自动打开，请点击“显示停止共享面板”。"],
  "Этот браузер не поддерживает плавающую панель. Остановите демонстрацию здесь.": ["This browser does not support the floating panel. Stop sharing here.", "此浏览器不支持悬浮面板。请在此停止共享。"],
  "Не удалось открыть панель остановки. Повторите попытку или остановите демонстрацию здесь.": ["Could not open the stop-sharing panel. Try again or stop sharing here.", "无法打开停止共享面板。请重试或在此停止共享。"],
  "Не удалось остановить демонстрацию. Повторите попытку.": ["Could not stop sharing. Please try again.", "无法停止共享，请重试。"],
  "Шепнуть": ["Whisper", "私下通话"],
  "Шепнуть: {name}": ["Whisper to {name}", "与 {name} 私下通话"],
  "Скачать чат · 24 часа": ["Download chat · 24 hours", "下载聊天 · 24 小时"],
  "Чат за последние 24 часа скачан.": ["Chat from the last 24 hours downloaded.", "已下载过去 24 小时的聊天。"],
  "Не удалось скачать чат. Попробуйте ещё раз.": ["Could not download chat. Please try again.", "无法下载聊天，请重试。"],
  "Сообщения хранятся 24 часа. Скачать чат можно в статистике.": ["Messages are kept for 24 hours. Download chat in Statistics.", "消息保留 24 小时。可在统计页面下载聊天。"],
  "История чата временно недоступна. Повторяем загрузку…": ["Chat history is temporarily unavailable. Retrying…", "聊天历史暂不可用，正在重试…"],
  "Показывать счётчики новых сообщений": ["Show unread message counts", "显示未读消息数"],
  "Чат: {count} новых сообщений": ["Chat: {count} unread messages", "聊天：{count} 条未读消息"],
  "Пока нет сообщений": ["No messages yet", "暂无消息"],
  "Отправка сообщений доступна после подключения к комнате.": ["You can send messages once connected to the room.", "连接到房间后即可发送消息。"],
  "Источники": ["Sources", "来源"],
  "Ожидание источника STUDIO PLAYBACK": ["Waiting for the STUDIO PLAYBACK source", "正在等待 STUDIO PLAYBACK 信号源"],
  "Ожидание источника Studio Return": ["Waiting for the Studio Return source", "正在等待 Studio Return 信号源"],
  "Выберите устройства вручную и подтвердите выбор. Эфир останется выключенным.": ["Select devices manually and confirm your choices. The broadcast will remain off.", "请手动选择设备并确认。直播将保持关闭。"],
  "Использовать выбранные устройства": ["Use selected devices", "使用所选设备"],
  "Не удалось включить звук Studio Return. Нажмите ON AIR в основной студии ещё раз.": ["Could not enable Studio Return audio. Click ON AIR again in the main studio.", "无法启用 Studio Return 音频。请在主控演播室中再次点击 ON AIR。"],
  "Камера и микрофон найдены по точным названиям. Предпросмотр запускается автоматически; публикация выключена.{outputMessage}": ["Camera and microphone found by exact names. Preview starts automatically; publishing is off.{outputMessage}", "已按完整名称找到摄像头和麦克风。预览将自动启动；发布已关闭。{outputMessage}"],
  "Выбрать": ["Select", "选择"],
  "Только вы": ["Only you", "仅您可见"],
  "Используйте наушники, чтобы звук студии не возвращался в ваш микрофон.": ["Use headphones to keep studio audio out of your microphone.", "请使用耳机，避免演播室声音传回您的麦克风。"],
  "Проверка устройств не подключает вас к эфиру.": ["Testing devices does not put you on air.", "测试设备不会让您进入直播。"],
  "Ваше превью": ["Your preview", "您的预览"],
  "Ваши устройства": ["Your devices", "您的设备"],
  "Готовы к подключению?": ["Ready to join?", "准备好加入了吗？"],
  "Тест нового оформления": ["New design preview", "新版界面测试"],
  "Новое оформление включено": ["New design enabled", "新版界面已启用"],
  "Прежнее оформление": ["Previous design", "原版界面"],
  "Все функции": ["All features", "全部功能"],
  "Выйти из теста оформления": ["Exit design preview", "退出界面测试"],
  "Переход отменён.": ["Transition cancelled.", "切换已取消。"],
  "Не удалось подготовить остановку устройств гостя.": ["Could not prepare to stop guest devices.", "无法准备停止嘉宾设备。"],
  "Передача гостя завершается.": ["Guest transmission is ending.", "嘉宾传输正在结束。"],
  "Не удалось остановить устройства гостя.": ["Could not stop guest devices.", "无法停止嘉宾设备。"],
  "Не удалось остановить передачу гостя.": ["Could not stop guest transmission.", "无法停止嘉宾传输。"],
  "Не удалось подтвердить остановку передачи гостя.": ["Could not confirm that guest transmission has stopped.", "无法确认嘉宾传输已停止。"],
  "Завершите выбор устройства или экрана и повторите переход в панель.": ["Finish selecting a device or screen, then retry opening the panel.", "请完成设备或屏幕选择，然后重试打开控制面板。"],
  "Не удалось завершить передачу гостя.": ["Could not end guest transmission.", "无法结束嘉宾传输。"],
  "Запрос отправлен. Гость должен принять роль в своей вкладке.": ["Request sent. The guest must accept the role in their tab.", "请求已发送。嘉宾需要在自己的标签页中接受角色。"],
  "Не удалось отклонить назначение.": ["Could not decline the role assignment.", "无法拒绝角色分配。"],
  "Не удалось предложить роль.": ["Could not offer the role.", "无法发送角色邀请。"],
  "Не удалось проверить назначение роли.": ["Could not check the role assignment.", "无法检查角色分配。"],
  "Ссылка модератора комнаты": ["Room moderator link", "房间主持助理链接"],
  "Приватный ответ": ["Private reply", "私密回复"],
  "Не удалось принять назначение.": ["Could not accept the role assignment.", "无法接受角色分配。"],
  "Некорректный адрес панели.": ["Invalid panel address.", "控制面板地址无效。"],
  "Ваш ответ слышит только собеседник. Программа не прерывается.": ["Only the person speaking to you hears your reply. The program continues.", "只有与您通话的人能听到您的回复。节目继续播放。"],
  "Не удалось безопасно завершить приватный ответ. Микрофон в эфире оставлен выключенным. Включите его вручную.": ["The private reply could not be ended safely. Your on-air microphone remains off. Turn it on manually.", "无法安全结束私密回复。您的直播麦克风保持关闭，请手动开启。"],
  "Отпустите, чтобы вернуться в эфир": ["Release to return to the program", "松开以返回节目"],
  "Приватная связь": ["Private talkback", "私密通话"],
  "Удерживайте кнопку для приватного ответа. Только ваш микрофон временно исключается из эфира; программа продолжает звучать.": ["Hold the button to reply privately. Only your microphone is temporarily removed from the program; the rest of the audio continues.", "按住按钮进行私密回复。只有您的麦克风会暂时退出节目，其余音频继续播放。"],
  "Удерживать: ответить приватно": ["Hold to reply privately", "按住进行私密回复"],
  "Нужен доступ персонала": ["Staff access is required", "需要工作人员权限"],
  "Вам предлагают стать администратором этой комнаты.": ["You have been offered administrator access to this room.", "您被邀请成为此房间的管理员。"],
  "Вам предлагают стать модератором этой комнаты.": ["You have been offered moderator access to this room.", "您被邀请成为此房间的主持助理。"],
  "Назначение роли": ["Role assignment", "角色分配"],
  "Гостевое подключение, камера и микрофон будут отключены. Панель откроется в этой вкладке.": ["Your guest connection, camera, and microphone will stop. The panel will open in this tab.", "您的嘉宾连接、摄像头和麦克风将停止。控制面板将在此标签页中打开。"],
  "Повторить переход в панель": ["Retry opening the panel", "重试打开控制面板"],
  "Не удалось перейти в панель. Повторите переход.": ["Could not open the panel. Please retry.", "无法打开控制面板，请重试。"],
  "Принять роль": ["Accept role", "接受角色"],
  "Назначить администратором": ["Make administrator", "指定为管理员"],
  "Назначить модератором": ["Make moderator", "指定为主持助理"],
  "Презентации": ["Presentations", "演示文稿"],
  "Откройте презентацию на своём компьютере и передайте переключение слайдов выбранному кастеру. Изображение показывайте через демонстрацию экрана.": ["Open a presentation on your computer and let a selected caster switch slides. Share the presentation through screen sharing.", "在您的电脑上打开演示文稿，并让所选主播切换幻灯片。请通过屏幕共享展示演示画面。"],
  "Открыть PDF на этом компьютере": ["Open a PDF on this computer", "在此电脑上打开 PDF"],
  "Текущая страница PDF": ["Current PDF page", "当前 PDF 页面"],
  "Предыдущая страница": ["Previous page", "上一页"],
  "Следующая страница": ["Next page", "下一页"],
  "Разрешить управление PDF": ["Allow PDF control", "允许控制 PDF"],
  "PDF остаётся в вашем браузере. Покажите эту вкладку через демонстрацию экрана.": ["The PDF stays in your browser. Share this tab through screen sharing.", "PDF 文件保留在您的浏览器中。请通过屏幕共享展示此标签页。"],
  "Подключить PowerPoint": ["Connect PowerPoint", "连接 PowerPoint"],
  "Запустите показ слайдов PowerPoint, скачайте помощник для своей системы и подтвердите управление на этом компьютере.": ["Start your PowerPoint slide show, download the helper for your operating system, and confirm control on this computer.", "启动 PowerPoint 幻灯片放映，下载适用于您操作系统的辅助程序，并在此电脑上确认允许控制。"],
  "Помощник для Windows": ["Windows helper", "Windows 辅助程序"],
  "Помощник для macOS": ["macOS helper", "macOS 辅助程序"],
  "В помощнике укажите адрес этого сайта и одноразовый код. Код действует 2 минуты.": ["Enter this website’s address and the one-time code in the helper. The code is valid for 2 minutes.", "在辅助程序中输入此网站地址和一次性代码。代码有效期为 2 分钟。"],
  "Одноразовый код подключения": ["One-time connection code", "一次性连接代码"],
  "Скопировать код": ["Copy code", "复制代码"],
  "Отменить подключение": ["Cancel connection", "取消连接"],
  "Управление презентацией": ["Presentation control", "演示文稿控制"],
  "Владелец:": ["Owner:", "所有者："],
  "Управляет:": ["Controlled by:", "控制者："],
  "Подключено": ["Connected", "已连接"],
  "Ожидаем подключения презентации.": ["Waiting for the presentation to connect.", "正在等待演示文稿连接。"],
  "Предыдущий слайд": ["Previous slide", "上一张幻灯片"],
  "Предпросмотр слайда {page}": ["Slide {page} preview", "第 {page} 张幻灯片预览"],
  "Следующий слайд": ["Next slide", "下一张幻灯片"],
  "Ожидаем подтверждение переключения…": ["Waiting for slide change confirmation…", "正在等待幻灯片切换确认…"],
  "Передать управление кастеру": ["Give control to a caster", "将控制权交给主播"],
  "Выберите кастера": ["Select a caster", "选择主播"],
  "Передать управление": ["Give control", "交出控制权"],
  "Забрать управление": ["Take back control", "收回控制权"],
  "Завершить управление презентацией": ["Stop presentation control", "停止演示文稿控制"],
  "Не удалось получить состояние презентации.": ["Could not retrieve presentation status.", "无法获取演示文稿状态。"],
  "Не удалось изменить управление презентацией.": ["Could not change presentation control.", "无法更改演示文稿控制。"],
  "Сначала откройте PDF.": ["Open a PDF first.", "请先打开 PDF。"],
  "Не удалось скопировать код.": ["Could not copy the code.", "无法复制代码。"],
  "Выберите PDF размером не более 100 МБ.": ["Choose a PDF no larger than 100 MB.", "请选择不超过 100 MB 的 PDF 文件。"],
  "Не удалось открыть PDF.": ["Could not open the PDF.", "无法打开 PDF。"],
  "Не удалось показать страницу PDF.": ["Could not display the PDF page.", "无法显示 PDF 页面。"],
  "Не удалось сменить страницу PDF.": ["Could not change the PDF page.", "无法切换 PDF 页面。"],
  "Управление презентацией отключено. Подключите его заново.": ["Presentation control disconnected. Connect it again.", "演示文稿控制已断开，请重新连接。"],
  "Invalid request origin": ["Invalid request origin", "请求来源无效"],
  "Request too large": ["Request too large", "请求过大"],
  "Invalid request": ["Invalid request", "请求无效"],
  "Too many requests": ["Too many requests", "请求过于频繁"],
  "Pairing expired or revoked": ["Pairing expired or revoked", "配对已过期或被撤销"],
  "Presentation owner disconnected or room changed": ["Presentation owner disconnected or room changed", "演示文稿所有者已断开连接，或房间已更改"],
  "Invalid connection": ["Invalid connection", "连接无效"],
  "Pairing already used": ["Pairing already used", "配对已被使用"],
  "Connection changed; pair again": ["Connection changed; pair again", "连接已更改，请重新配对"],
  "Invalid presentation status": ["Invalid presentation status", "演示文稿状态无效"],
  "Invalid command result": ["Invalid command result", "命令结果无效"],
  "Command result is stale": ["Command result is stale", "命令结果已过期"],
  "Invalid studio": ["Invalid studio", "演播室无效"],
  "Invalid room": ["Invalid room", "房间无效"],
  "Current caster session required": ["Current caster session required", "需要当前有效的主播会话"],
  "Room not found": ["Room not found", "未找到房间"],
  "Choose PowerPoint or PDF": ["Choose PowerPoint or PDF", "请选择 PowerPoint 或 PDF"],
  "Presentation is unavailable": ["Presentation is unavailable", "演示文稿不可用"],
  "Only the caster who shared it can stop presentation control": ["Only the caster who shared it can stop presentation control", "只有共享演示文稿的主播才能停止演示文稿控制"],
  "Only the presentation owner can delegate control": ["Only the presentation owner can delegate control", "只有演示文稿所有者才能转交控制权"],
  "Caster is no longer in this room": ["Caster is no longer in this room", "主播已不在此房间中"],
  "Only next and previous are supported": ["Only next and previous are supported", "仅支持下一张和上一张"],
  "The owner has not granted you control": ["The owner has not granted you control", "所有者尚未授予您控制权"],
  "Presentation is offline or the previous command is still pending": ["Presentation is offline or the previous command is still pending", "演示文稿已离线，或上一条命令仍在等待处理"],
  "Presentation control is temporarily unavailable": ["Presentation control is temporarily unavailable", "演示文稿控制暂时不可用"],
  "Presentation capacity reached": ["Presentation capacity reached", "演示文稿数量已达上限"],
  "Presentation command was not confirmed": ["Presentation command was not confirmed", "演示文稿命令未获确认"],
  "PowerPoint could not navigate the selected slide show.": ["PowerPoint could not navigate the selected slide show.", "PowerPoint 无法切换所选放映中的幻灯片。"],
  "Unsupported command": ["Unsupported command", "不支持的命令"],
  "Use your CastLink HTTPS server address.": ["Use your CastLink HTTPS server address.", "请使用您的 CastLink 服务器 HTTPS 地址。"],
  "Invalid pairing code.": ["Invalid pairing code.", "配对代码无效。"],
  "Pairing was not confirmed.": ["Pairing was not confirmed.", "配对未获确认。"],
  "The selected presentation changed.": ["The selected presentation changed.", "所选演示文稿已更改。"],
  "Stale command; pair again.": ["Stale command; pair again.", "命令已过期，请重新配对。"],
  "Enter the HTTPS address of your CastLink server.": ["Enter the HTTPS address of your CastLink server.", "请输入您的 CastLink 服务器 HTTPS 地址。"],
  "Start the slide show in desktop PowerPoint first.": ["Start the slide show in desktop PowerPoint first.", "请先在桌面版 PowerPoint 中启动幻灯片放映。"],
  "Invalid slide show number.": ["Invalid slide show number.", "幻灯片放映编号无效。"],
  "Server did not confirm this pairing.": ["Server did not confirm this pairing.", "服务器未确认此次配对。"],
  "The selected slide show changed. Pair again.": ["The selected slide show changed. Pair again.", "所选幻灯片放映已更改，请重新配对。"],
  "Stale or invalid presentation command. Pair again.": ["Stale or invalid presentation command. Pair again.", "演示文稿命令已过期或无效，请重新配对。"],
  "Страница PDF": ["PDF page", "PDF 页面"],
  "Загрузка PDF…": ["Loading PDF…", "正在加载 PDF…"],
  "Эфирный звук временно выключен на время приватного разговора.": ["Program audio is temporarily muted during the private conversation.", "私密通话期间节目音频已暂时静音。"],
  "Усиление микрофона недоступно в этом браузере": ["Microphone gain is unavailable in this browser", "此浏览器不支持麦克风增益"],
  "Недопустимое усиление микрофона": ["Invalid microphone gain", "无效的麦克风增益"],
  "Микрофон уже использует другую обработку звука": ["The microphone is already using another audio processor", "麦克风已在使用其他音频处理器"],
  "Не удалось изменить усиление микрофона": ["Could not change microphone gain", "无法更改麦克风增益"],
  "Приватная связь недоступна": ["Private talkback is unavailable", "私密通话不可用"],
  "Приватная связь со студией": ["Private talkback with the studio", "与演播室私密通话"],
  "Разговор слышите только вы и выбранная студия. Ваш микрофон в общей комнате временно выключен.": ["Only you and the selected studio can hear this conversation. Your microphone in the main room is temporarily muted.", "只有您和所选演播室能听到此对话。您在主房间的麦克风已暂时静音。"],
  "Приватный ответ студии": ["Private reply to the studio", "私密回复演播室"],
  "Завершить приватный ответ": ["Stop private reply", "停止私密回复"],
  "Ответить приватно": ["Reply privately", "私密回复"],
  "Вы отвечаете приватно. Другие гости и эфир вас не слышат.": ["You are replying privately. Other guests and the program cannot hear you.", "您正在私密回复。其他嘉宾和节目输出无法听到您的声音。"],
  "Это устройства компьютера основной студии.": ["These are devices on the primary studio computer.", "这些是主演播室电脑上的设备。"],
  "Захват выбранной камеры и микрофона начнётся при включении проверки Studio Return или ON AIR.": ["Capture of the selected camera and microphone starts when you test Studio Return or go ON AIR.", "测试 Studio Return 或开启 ON AIR 时，将启动所选摄像头和麦克风。"],
  "Дождитесь завершения включения или выключения эфира.": ["Wait for the ON AIR transition to finish.", "请等待直播开启或关闭操作完成。"],
  "Не удалось восстановить устройства Studio Return": ["Could not restore Studio Return devices", "无法恢复 Studio Return 设备"],
  "Проверить камеру": ["Test camera", "测试摄像头"],
  "Остановить тест камеры": ["Stop camera test", "停止摄像头测试"],
  "Уровень микрофона гостя": ["Guest microphone level", "嘉宾麦克风音量"],
  "Громкость звука у гостя": ["Guest playback volume", "嘉宾播放音量"],
  "Остановить показ экрана гостя": ["Stop guest screen sharing", "停止嘉宾屏幕共享"],
  "Изображение камеры кастера": ["Caster camera image", "主播摄像头画面"],
  "Масштаб камеры": ["Camera zoom", "摄像头缩放"],
  "Смещение по горизонтали": ["Horizontal offset", "水平偏移"],
  "Смещение по вертикали": ["Vertical offset", "垂直偏移"],
  "Поворот камеры": ["Camera rotation", "摄像头旋转"],
  "Отразить по горизонтали": ["Flip horizontally", "水平翻转"],
  "Отразить по вертикали": ["Flip vertically", "垂直翻转"],
  "Сбросить изображение": ["Reset image", "重置画面"],
  "Кастер отклонил запрос": ["The caster declined the request", "主播拒绝了请求"],
  "Кастер подтвердил настройки. Они применятся при включении.": ["The caster approved the settings. They will apply when enabled.", "主播已确认设置，将在开启时应用。"],
  "Кастер подтвердил настройки. Изменения применены.": ["The caster approved the settings. Changes applied.", "主播已确认设置，更改已应用。"],

  "Источник видео студии": ["Studio video source", "演播室视频源"],
  "Камера / видеоустройство": ["Camera / video device", "摄像头 / 视频设备"],
  "Чёрный фон": ["Black background", "黑色背景"],
  "Выключить звук выхода": ["Mute output", "静音输出"],
  "Выход: звук выключен": ["Output muted", "输出已静音"],

  "Резервные сервера": ["Backup servers", "备用服务器"],
  "Мультивью": ["Multiview", "多画面"],
  "Системные настройки": ["System settings", "系统设置"],
  "Закрыть настройки": ["Close settings", "关闭设置"],
  "Демонстрация": ["Share", "共享"],
  "Загрузить": ["Upload", "上传"],
  "Реакции": ["Reactions", "互动表情"],
  "Настройки": ["Settings", "设置"],
  "Не удалось восстановить прежний выход звука: {message}": ["Could not restore the previous audio output: {message}", "无法恢复之前的音频输出：{message}"],
  "Выход звука": ["Audio output", "音频输出"],
  "Отклонить": ["Decline", "拒绝"],
  "Видеокодек гостя": ["Guest video codec", "访客视频编解码器"],
  "Видеокодек {name}": ["Video codec for {name}", "{name} 的视频编解码器"],
  "Кодек применится при включении камеры.": ["The codec will apply when the camera is enabled.", "开启摄像头时将应用此编解码器。"],
  "Кодек камеры подтверждён: {codec}.": ["Camera codec confirmed: {codec}.", "摄像头编解码器已确认：{codec}。"],
  "Кодек камеры не подтверждён.": ["Camera codec is unconfirmed.", "摄像头编解码器尚未确认。"],
  "Смена кодека кратко прерывает только видео гостя. AV1 требует поддержки браузера получателя и выхода OBS/vMix; аппаратное ускорение не гарантировано.": ["Changing the codec briefly interrupts guest video. AV1 requires support in the receiving browser and OBS/vMix output; hardware acceleration is not guaranteed.", "更改编解码器会短暂中断访客视频。AV1 需要接收端浏览器和 OBS/vMix 输出支持；不保证硬件加速。"],
  "Гость не подтвердил выбранный видеокодек": ["The guest did not confirm the selected video codec", "访客未确认所选视频编解码器"],
  "Кодек {codec} не поддерживается браузером гостя.": ["Codec {codec} is not supported by the guest browser.", "访客浏览器不支持编解码器 {codec}。"],
  "Не удалось согласовать кодек {codec} с сервером для камеры гостя.": ["Could not negotiate codec {codec} with the server for the guest camera.", "无法为访客摄像头与服务器协商编解码器 {codec}。"],
  "Смена кодека отменена из-за переподключения": ["Codec change cancelled due to reconnection", "因重新连接而取消了编解码器更改"],
  "Не удалось восстановить камеру": ["Could not restore the camera", "无法恢复摄像头"],
  "Микрофон кастера": ["Caster microphone", "主播麦克风"],
  "Камера кастера": ["Caster camera", "主播摄像头"],
  "Выход звука кастера": ["Caster audio output", "主播音频输出"],
  "{device} — {name}": ["{device} — {name}", "{device} — {name}"],
  "Не удалось получить устройства кастера": ["Could not retrieve caster devices", "无法获取主播设备"],
  "Не удалось запросить смену устройства кастера": ["Could not request a caster device change", "无法请求更改主播设备"],
  "Ожидаем решения кастера…": ["Waiting for the caster’s decision…", "正在等待主播决定…"],
  "Кастер не ответил на запрос устройства вовремя": ["The caster did not respond to the device request in time", "主播未及时回应设备请求"],
  "Кастер отклонил смену устройства": ["The caster declined the device change", "主播拒绝了设备更改"],
  "Кастер подтвердил выбор. Устройство применится при включении.": ["The caster confirmed the selection. It will apply when enabled.", "主播已确认选择。开启时将应用此设备。"],
  "Кастер подтвердил смену. Устройство проверено.": ["The caster confirmed the change. The device was verified.", "主播已确认更改。设备已验证。"],
  "Кастер отключён": ["Caster disconnected", "主播已断开连接"],
  "Смена устройств требует подтверждения кастера": ["Device changes require the caster’s confirmation", "更改设备需要主播确认"],
  "Ожидаем список устройств кастера…": ["Waiting for the caster’s device list…", "正在等待主播设备列表…"],
  "Браузер кастера не поддерживает выбор выхода звука": ["The caster browser does not support audio output selection", "主播浏览器不支持选择音频输出"],
  "Студия просит сменить устройство": ["The studio requests a device change", "导播台请求更改设备"],
  "Смена произойдёт только после вашего подтверждения. Выключенные камера и микрофон останутся выключенными.": ["The change will happen only after your confirmation. Disabled camera and microphone will stay off.", "只有在您确认后才会更改。已关闭的摄像头和麦克风将保持关闭。"],
  "Переключаем устройство…": ["Switching device…", "正在切换设备…"],
  "Запрос устройства уже устарел": ["The device request has expired", "设备请求已过期"],
  "Осталось {seconds} с": ["{seconds} s remaining", "剩余 {seconds} 秒"],
  "Подтвердить смену": ["Confirm change", "确认更改"],
  "Браузер не подтвердил выбранный микрофон": ["The browser did not confirm the selected microphone", "浏览器未确认所选麦克风"],
  "Браузер не подтвердил устройство и обработку микрофона": ["The browser did not confirm the microphone device and processing", "浏览器未确认麦克风设备和处理设置"],
  "Браузер изменил состояние выключенного микрофона": ["The browser changed the disabled microphone state", "浏览器更改了已关闭麦克风的状态"],
  "Не удалось восстановить прежний микрофон: {message}": ["Could not restore the previous microphone: {message}", "无法恢复之前的麦克风：{message}"],
  "Браузер не подтвердил выбранную камеру": ["The browser did not confirm the selected camera", "浏览器未确认所选摄像头"],
  "Браузер не подтвердил устройство и состояние камеры": ["The browser did not confirm the camera device and state", "浏览器未确认摄像头设备和状态"],
  "Не удалось восстановить прежнюю камеру: {message}": ["Could not restore the previous camera: {message}", "无法恢复之前的摄像头：{message}"],
  "Настройки кастера ещё не готовы": ["Caster settings are not ready yet", "主播设置尚未就绪"],
  "Настройки кастера сейчас заняты": ["Caster settings are currently busy", "主播设置当前正忙"],
  "Устройство недоступно в подтверждённом списке кастера": ["The device is unavailable in the caster’s confirmed list", "设备不在主播已确认的列表中"],
  "Кастер больше не подключён": ["The caster is no longer connected", "主播已断开连接"],
  "Слишком много запросов устройств": ["Too many device requests", "设备请求过多"],
  "Кастер уже переподключился. Обновите состояние.": ["The caster has reconnected. Refresh the state.", "主播已重新连接。请刷新状态。"],
  "Предыдущий запрос устройства ещё ожидает ответа": ["The previous device request is still awaiting a response", "上一个设备请求仍在等待回应"],
  "Не удалось подтвердить студии устройства кастера": ["Could not confirm caster devices to the studio", "无法向导播台确认主播设备"],
  "Смена устройства отменена из-за переподключения или истечения запроса": ["Device change cancelled due to reconnection or request expiry", "因重新连接或请求过期而取消了设备更改"],
  "Не удалось сменить устройство": ["Could not change the device", "无法更改设备"],
  "Системный выход звука": ["System audio output", "系统音频输出"],

  "Во весь экран": [
    "Full screen",
    "全屏"
  ],
  "Не удалось загрузить комнаты": [
    "Could not load rooms",
    "无法加载房间"
  ],
  "Не удалось получить список серверов.": [
    "Could not retrieve the server list.",
    "无法获取服务器列表。"
  ],
  "Список серверов временно недоступен.": [
    "The server list is temporarily unavailable.",
    "服务器列表暂时不可用。"
  ],
  "Комната перенесена. Устройства браузера нужно подтвердить на этом сервере; публикация пока выключена.": [
    "Room transferred. Confirm browser devices on this server; publishing is currently off.",
    "房间已转移。请在此服务器上确认浏览器设备；目前尚未发布。"
  ],
  "Дождитесь подтверждения подключения основной студии, затем повторите перенос.": [
    "Wait for the primary studio connection to be confirmed, then retry the transfer.",
    "请等待主导播台确认连接，然后重试转移。"
  ],
  "Не удалось начать перенос комнаты.": [
    "Could not start the room transfer.",
    "无法开始转移房间。"
  ],
  "Подготовлен перенос комнаты. Участники переподключатся на целевом сервере.": [
    "Room transfer prepared. Participants will reconnect on the target server.",
    "房间转移已准备就绪。参与者将在目标服务器上重新连接。"
  ],
  "Не удалось перенести комнату. Текущая сессия продолжает работать.": [
    "Could not transfer the room. The current session continues to work.",
    "无法转移房间。当前会话仍在运行。"
  ],
  "Ошибка изменения комнаты": [
    "Could not update the room",
    "无法更新房间"
  ],
  "Не удалось обновить список комнат": [
    "Could not refresh the room list",
    "无法刷新房间列表"
  ],
  "Ошибка создания": [
    "Could not create the room",
    "无法创建房间"
  ],
  "Не удалось изменить настройки комнаты": [
    "Could not change room settings",
    "无法更改房间设置"
  ],
  "Удалить комнату «{roomName}» из списка Studio?": [
    "Remove room “{roomName}” from the Studio list?",
    "从导播台列表中移除房间“{roomName}”？"
  ],
  "Ошибка удаления": [
    "Could not delete the room",
    "无法删除房间"
  ],
  "Отключить «{name}» от комнаты? Участник сможет войти снова.": [
    "Disconnect “{name}” from the room? They will be able to join again.",
    "将“{name}”移出房间？该参与者可以再次加入。"
  ],
  "Не удалось отключить участника": [
    "Could not disconnect the participant",
    "无法断开参与者的连接"
  ],
  "Ошибка отключения": [
    "Disconnection failed",
    "断开连接失败"
  ],
  "Подключение…": [
    "Connecting…",
    "正在连接…"
  ],
  "ожидание": [
    "waiting",
    "等待中"
  ],
  "Ожидание нового замера исходящего потока основной студии": [
    "Waiting for a new measurement of the primary studio outgoing stream",
    "正在等待主导播台出站流的新测量数据"
  ],
  "ON AIR={current}; публикация выключена": [
    "ON AIR={current}; publishing is off",
    "ON AIR={current}；发布已关闭"
  ],
  "Плохая": [
    "Poor",
    "差"
  ],
  "Средняя": [
    "Fair",
    "一般"
  ],
  "Хорошая": [
    "Good",
    "良好"
  ],
  "Не удалось снять замер: {value0}": [
    "Could not measure: {value0}",
    "无法测量：{value0}"
  ],
  "ошибка WebRTC": [
    "WebRTC error",
    "WebRTC 错误"
  ],
  "Не удалось определить роль Studio Panel": [
    "Could not determine the Studio Panel role",
    "无法确定导播台角色"
  ],
  "Не удалось передать настройки переноса основной студии": [
    "Could not send primary studio transfer settings",
    "无法发送主导播台的转移设置"
  ],
  "Онлайн": [
    "Online",
    "在线"
  ],
  "Ошибка подключения": [
    "Connection error",
    "连接错误"
  ],
  "нет publications": [
    "no publications",
    "无发布流"
  ],
  "Источник не поддерживает 1920×1080. Выберите Full HD камеру или настройте выход источника на 1920×1080.": [
    "The source does not support 1920×1080. Choose a Full HD camera or set the source output to 1920×1080.",
    "此来源不支持 1920×1080。请选择全高清摄像头，或将来源输出设置为 1920×1080。"
  ],
  "Не удалось открыть устройства Studio Return": [
    "Could not open Studio Return devices",
    "无法打开 Studio Return 设备"
  ],
  "Дождитесь сохранения видеокодека и режима потока": [
    "Wait for the video codec and stream mode to be saved",
    "请等待视频编解码器和流模式保存完成"
  ],
  "Дождитесь готовности выбранных устройств Studio Return": [
    "Wait for the selected Studio Return devices to be ready",
    "请等待所选 Studio Return 设备就绪"
  ],
  "Дождитесь готовности предпросмотра Studio Return": [
    "Wait for the Studio Return preview to be ready",
    "请等待 Studio Return 预览就绪"
  ],
  "Нет видео или аудио Studio Return": [
    "Studio Return video or audio is missing",
    "缺少 Studio Return 视频或音频"
  ],
  "Ошибка публикации": [
    "Publishing error",
    "发布错误"
  ],
  "Не найден опубликованный видеопоток Studio Return": [
    "Published Studio Return video stream not found",
    "找不到已发布的 Studio Return 视频流"
  ],
  "LiveKit не предоставил RTCRtpSender для Studio Return": [
    "LiveKit did not provide an RTCRtpSender for Studio Return",
    "LiveKit 未为 Studio Return 提供 RTCRtpSender"
  ],
  "Не удалось повторно применить лимиты видеокодировщика": [
    "Could not reapply video encoder limits",
    "无法重新应用视频编码器限制"
  ],
  "Studio Panel ещё подключается": [
    "Studio Panel is still connecting",
    "导播台仍在连接"
  ],
  "Не удалось отправить команду Studio Panel": [
    "Could not send the Studio Panel command",
    "无法发送导播台命令"
  ],
  "Ошибка общего управления": [
    "Shared control error",
    "共享控制错误"
  ],
  "Кодек и режим видеопотока меняются только в OFF AIR.": [
    "The video codec and stream mode can only be changed while OFF AIR.",
    "仅在 OFF AIR 状态下可更改视频编解码器和流模式。"
  ],
  "Не удалось изменить качество эфира": [
    "Could not change broadcast quality",
    "无法更改直播质量"
  ],
  "Для смены камеры или микрофона выключите эфир основной студии.": [
    "Turn off the primary studio broadcast to change its camera or microphone.",
    "请关闭主导播台直播后再更换摄像头或麦克风。"
  ],
  "Выбранное устройство отключено от основной студии. Обновите список и повторите выбор.": [
    "The selected device is disconnected from the primary studio. Refresh the list and select it again.",
    "所选设备已与主导播台断开连接。请刷新列表后重新选择。"
  ],
  "Браузер основной студии не поддерживает выбор динамиков.": [
    "The primary studio browser does not support speaker selection.",
    "主导播台的浏览器不支持选择扬声器。"
  ],
  "Не удалось выбрать устройство основной студии": [
    "Could not select a primary studio device",
    "无法选择主导播台设备"
  ],
  "Предпросмотр Studio Return не стал готов за отведённое время. Проверьте источник перед повторным включением эфира.": [
    "Studio Return preview did not become ready in time. Check the source before starting the broadcast again.",
    "Studio Return 预览未能及时就绪。请检查来源后再重新开始直播。"
  ],
  "Не удалось применить команду ON AIR. Проверьте устройства и повторите действие.": [
    "Could not apply the ON AIR command. Check devices and try again.",
    "无法执行 ON AIR 命令。请检查设备后重试。"
  ],
  "Не удалось применить команду эфира": [
    "Could not apply the broadcast command",
    "无法执行直播命令"
  ],
  "Не удалось проверить управление Studio Panel": [
    "Could not check Studio Panel control",
    "无法检查导播台控制权限"
  ],
  "Ошибка связи с Studio Panel": [
    "Studio Panel communication error",
    "导播台通信错误"
  ],
  "Системный выход": [
    "System output",
    "系统输出"
  ],
  "Основная студия потеряла управление": [
    "The primary studio lost control",
    "主导播台失去控制权限"
  ],
  "Не удалось продлить управление": [
    "Could not renew control",
    "无法续期控制权限"
  ],
  "Не удалось включить эфир после подготовки предпросмотра.": [
    "Could not start the broadcast after preparing the preview.",
    "准备预览后无法开始直播。"
  ],
  " Выход звука выбран системный; при необходимости измените его вручную.": [
    " System audio output selected; change it manually if needed.",
    " 已选择系统音频输出；如有需要，请手动更改。"
  ],
  "Камера и микрофон найдены по точным названиям. Проверяем предпросмотр перед восстановлением эфира.{outputMessage}": [
    "Camera and microphone found by exact names. Checking the preview before restoring the broadcast.{outputMessage}",
    "已按完整名称找到摄像头和麦克风。正在检查预览，然后恢复直播。{outputMessage}"
  ],
  "Камера и микрофон найдены по точным названиям. Предпросмотр восстановлен; публикация выключена.{outputMessage}": [
    "Camera and microphone found by exact names. Preview restored; publishing is off.{outputMessage}",
    "已按完整名称找到摄像头和麦克风。预览已恢复；发布已关闭。{outputMessage}"
  ],
  "Камера и микрофон найдены по точным названиям. Выберите «Проверить Studio Return», когда будете готовы.{outputMessage}": [
    "Camera and microphone found by exact names. Select “Check Studio Return” when ready.{outputMessage}",
    "已按完整名称找到摄像头和麦克风。准备好后请选择“检查 Studio Return”。{outputMessage}"
  ],
  "камеру": [
    "camera",
    "摄像头"
  ],
  "микрофон": [
    "microphone",
    "麦克风"
  ],
  " и ": [
    " and ",
    "和"
  ],
  "Не удалось однозначно сопоставить {value0}. Проверьте и выберите устройства вручную; эфир останется выключенным.": [
    "Could not uniquely match {value0}. Check and select devices manually; the broadcast will remain off.",
    "无法唯一匹配{value0}。请检查并手动选择设备；直播将保持关闭。"
  ],
  "источники": [
    "sources",
    "来源"
  ],
  "Разрешите доступ к камере и микрофону, затем повторите: {message}": [
    "Allow camera and microphone access, then retry: {message}",
    "请允许访问摄像头和麦克风，然后重试：{message}"
  ],
  "Нужен доступ к камере и микрофону для сопоставления устройств.": [
    "Camera and microphone access is required to match devices.",
    "匹配设备需要访问摄像头和麦克风。"
  ],
  "Не удалось задать лимит камеры": [
    "Could not set the camera limit",
    "无法设置摄像头限制"
  ],
  "Лимит камеры не применён": [
    "Camera limit was not applied",
    "未能应用摄像头限制"
  ],
  "Не удалось перевести гостя": [
    "Could not move the guest",
    "无法转移嘉宾"
  ],
  "Свежие измерения": [
    "Fresh measurements",
    "最新测量数据"
  ],
  "Основная студия офлайн. Ожидаем повторное подключение.": [
    "The primary studio is offline. Waiting for reconnection.",
    "主导播台已离线。正在等待重新连接。"
  ],
  "Измерения устарели. Ожидаем новый замер.": [
    "Measurements are stale. Waiting for a new sample.",
    "测量数据已过期。正在等待新数据。"
  ],
  "Ожидание первого замера…": [
    "Waiting for the first sample…",
    "正在等待首次测量…"
  ],
  "Раздел студии": [
    "Studio section",
    "导播台栏目"
  ],
  "Студия": [
    "Studio",
    "导播台"
  ],
  "Участники": [
    "Participants",
    "参与者"
  ],
  "Статистика": [
    "Statistics",
    "统计"
  ],
  "АКТИВНАЯ КОМНАТА": [
    "ACTIVE ROOM",
    "当前房间"
  ],
  "гостей в комнате": [
    "guests in the room",
    "位嘉宾在房间中"
  ],
  "Выйти из комнаты": [
    "Leave room",
    "离开房间"
  ],
  "РАБОЧАЯ СТУДИЯ": [
    "STUDIO WORKSPACE",
    "导播工作台"
  ],
  "Настройки комнаты": [
    "Room settings",
    "房间设置"
  ],
  "Комната": [
    "Room",
    "房间"
  ],
  "Основная студия": [
    "Primary studio",
    "主导播台"
  ],
  "Администратор": [
    "Administrator",
    "管理员"
  ],
  "Подключение": [
    "Connecting",
    "正在连接"
  ],
  "Не удалось принять управление": [
    "Could not take control",
    "无法接管控制权限"
  ],
  "Управление занято основной студией": [
    "The primary studio currently holds control",
    "主导播台当前占用控制权"
  ],
  "Фон и размытие камеры": ["Camera background and blur", "摄像头背景和虚化"],
  "Эффект камеры": ["Camera effect", "摄像头效果"],
  "Без эффекта": ["No effect", "无效果"],
  "Размытие фона": ["Blur background", "背景虚化"],
  "Заменить фон": ["Replace background", "更换背景"],
  "Загрузить фон": ["Upload background", "上传背景"],
  "Применяем эффект…": ["Applying effect…", "正在应用效果…"],
  "Эффект применится при включении камеры": ["The effect will apply when the camera is on", "打开摄像头后将应用效果"],
  "Выбран свой фон": ["Custom background selected", "已选择自定义背景"],
  "Эффект виден всем участникам": ["All participants can see the effect", "所有参与者均可看到效果"],
  "Выберите JPG, PNG или WebP до 10 МБ": ["Choose a JPG, PNG or WebP up to 10 MB", "请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片"],
  "Не удалось применить эффект камеры": ["Could not apply camera effect", "无法应用摄像头效果"],
  "Этот браузер не поддерживает эффекты фона камеры.": ["This browser does not support camera background effects.", "此浏览器不支持摄像头背景效果。"],
  "Не удалось применить эффект фона камеры. Попробуйте отключить эффект или выбрать другое изображение.": ["Could not apply the camera background effect. Try disabling it or choosing another image.", "无法应用摄像头背景效果。请尝试关闭效果或选择其他图片。"],
  "Камера уже использует другой обработчик видео.": ["The camera is already using another video processor.", "摄像头已在使用其他视频处理器。"],
  "Принять управление": [
    "Take control",
    "接管控制权限"
  ],
  "Студия включила только свой просмотр": [
    "The studio enabled studio-only viewing",
    "导播台已开启仅观看导播台模式"
  ],
  "Проверка Studio Return остановлена": [
    "Studio Return check stopped",
    "Studio Return 检查已停止"
  ],
  "Приглашения и доступы": [
    "Invitations and access",
    "邀请和访问权限"
  ],
  "Зрителей отдельного потока:": [
    "Separate stream viewers:",
    "独立流观看人数："
  ],
  "Не удалось изменить режим видео.": [
    "Could not change video mode.",
    "无法更改视频模式。"
  ],
  "Не удалось изменить режим комнаты": [
    "Could not change room mode",
    "无法更改房间模式"
  ],
  "Ошибка режима комнаты": [
    "Room mode error",
    "房间模式错误"
  ],
  "Диагностика:": [
    "Diagnostics:",
    "诊断："
  ],
  "Параметры комнаты восстановлены. Проверьте источники перед эфиром.": [
    "Room settings restored. Check sources before going live.",
    "房间设置已恢复。请在直播前检查来源。"
  ],
  "Проверяем устройства…": [
    "Checking devices…",
    "正在检查设备…"
  ],
  "Сопоставить прежние устройства": [
    "Match previous devices",
    "匹配之前的设备"
  ],
  "Не удалось переключить вывод: {error}": [
    "Could not switch output: {error}",
    "无法切换输出：{error}"
  ],
  "Предпросмотр видео и аудио, которые отправляются гостям.": [
    "Preview of video and audio sent to guests.",
    "发送给嘉宾的视频和音频预览。"
  ],
  "Мой Studio Return — мониторинг": [
    "My Studio Return — monitoring",
    "我的 Studio Return — 监听"
  ],
  "Эти переключатели меняют только предпросмотр. ON AIR управляет эфиром. Для прослушивания собственного микрофона используйте наушники.": [
    "These switches only affect the preview. ON AIR controls the broadcast. Use headphones to monitor your own microphone.",
    "这些开关仅影响预览。ON AIR 控制直播。监听自己的麦克风时请使用耳机。"
  ],
  "Лимит камеры задаёт общий бюджет кодировщика гостя и выбор слоя для предпросмотра. Это не CBR; фактический битрейт зависит от кадра и сети.": [
    "The camera limit sets the guest encoder budget and preview layer selection. This is not CBR; actual bitrate depends on the picture and network.",
    "摄像头限制设置嘉宾编码器的总码率预算和预览层选择。此设置并非 CBR；实际码率取决于画面和网络。"
  ],
  "Видео гостей": [
    "Guest video",
    "嘉宾视频"
  ],
  "Индивидуальные выходы · видео + аудио": [
    "Individual outputs · video + audio",
    "独立输出 · 视频 + 音频"
  ],
  "Не удалось изменить автоматику.": [
    "Could not change automatic failover.",
    "无法更改自动故障转移设置。"
  ],
  "Не удалось активировать резерв.": [
    "Could not activate the reserve.",
    "无法启用备用服务器。"
  ],
  "Студия запустила перенос. Подключаемся на другом сервере…": [
    "The studio started a transfer. Connecting on another server…",
    "导播台已开始转移。正在连接另一台服务器…"
  ],
  "Сервер не выдал идентификатор участника": [
    "The server did not provide a participant identity",
    "服务器未提供参与者标识"
  ],
  "Настройки гостя сейчас заняты": [
    "Guest settings are currently busy",
    "嘉宾设置目前正在处理中"
  ],
  "Смена режима отменена из-за переподключения": [
    "Mode change cancelled due to reconnection",
    "因重新连接，模式切换已取消"
  ],
  "Не удалось сменить режим микрофона": [
    "Could not change microphone mode",
    "无法更改麦克风模式"
  ],
  "Запасной маршрут TURN не настроен": [
    "The backup TURN route is not configured",
    "尚未配置备用 TURN 路由"
  ],
  "Не удалось подтвердить подключение по новому маршруту": [
    "Could not confirm connection using the new route",
    "无法确认通过新路由的连接"
  ],
  "Не удалось сменить маршрут": [
    "Could not change the route",
    "无法更改路由"
  ],
  "Перенос или выход отменил команду": [
    "Transfer or exit cancelled the command",
    "转移或退出取消了命令"
  ],
  "На главную": [
    "Home",
    "首页"
  ],
  "Войти снова": [
    "Join again",
    "重新加入"
  ],
  "Проверка комнаты…": [
    "Checking room…",
    "正在检查房间…"
  ],
  "Комната не найдена": [
    "Room not found",
    "找不到房间"
  ],
  "Такой комнаты не существует. Проверьте ссылку или обратитесь в студию.": [
    "This room does not exist. Check the link or contact the studio.",
    "此房间不存在。请检查链接或联系导播台。"
  ],
  "Как вас представить в эфире?": [
    "How should we introduce you on air?",
    "直播中如何介绍您？"
  ],
  "Например: Алексей": [
    "For example: Alex",
    "例如：小明"
  ],
  "Продолжить": [
    "Continue",
    "继续"
  ],
  "УЧАСТНИК ЭФИРА": [
    "BROADCAST PARTICIPANT",
    "直播参与者"
  ],
  "КОМНАТА": [
    "ROOM",
    "房间"
  ],
  "В КОМНАТЕ ·": [
    "IN THE ROOM ·",
    "房间内 ·"
  ],
  "Вы": [
    "You",
    "您"
  ],
  "Гость комнаты": [
    "Room guest",
    "房间嘉宾"
  ],
  "КОМНАТА В ЭФИРЕ": [
    "LIVE ROOM",
    "直播房间"
  ],
  "Повторить подключение": [
    "Retry connection",
    "重试连接"
  ],
  "Включить звук от студии": [
    "Enable studio audio",
    "开启导播台音频"
  ],
  "Вы вышли из комнаты.": [
    "You left the room.",
    "您已离开房间。"
  ],
  "ЛИЧНЫЕ ПАРАМЕТРЫ": [
    "PERSONAL SETTINGS",
    "个人设置"
  ],
  "Устройства и мониторинг": [
    "Devices and monitoring",
    "设备和监听"
  ],
  "Собственный мониторинг": [
    "Self monitoring",
    "自身监听"
  ],
  "Звук, видео и громкость меняются только для вас. Другие участники и выходы vMix не затрагиваются.": [
    "Audio, video and volume changes affect only you. Other participants and vMix outputs are unaffected.",
    "音频、视频和音量更改仅对您生效。不影响其他参与者和 vMix 输出。"
  ],
  "Я": [
    "Me",
    "我"
  ],
  "Ожидание других участников.": [
    "Waiting for other participants.",
    "正在等待其他参与者。"
  ],
  "Не удалось выполнить команду студии: {value0}": [
    "Could not execute the studio command: {value0}",
    "无法执行导播台命令：{value0}"
  ],
  "ошибка устройства": [
    "device error",
    "设备错误"
  ],
  "Студия отключила вас от комнаты.": [
    "The studio disconnected you from the room.",
    "导播台已将您移出房间。"
  ],
  "Соединение завершилось после попыток восстановления. Можно подключиться снова без обновления страницы.": [
    "Connection ended after recovery attempts. You can connect again without refreshing the page.",
    "尝试恢复后连接已结束。您可以重新连接，无需刷新页面。"
  ],
  "Не удалось восстановить микрофон": [
    "Could not restore the microphone",
    "无法恢复麦克风"
  ],
  "Подключение через запасной маршрут TURN…": [
    "Connecting through the backup TURN route…",
    "正在通过备用 TURN 路由连接…"
  ],
  "Не удалось включить микрофон": [
    "Could not enable the microphone",
    "无法开启麦克风"
  ],
  "Недоступно браузеру": [
    "Unavailable to the browser",
    "浏览器无法获取"
  ],
  "Неизвестная камера": [
    "Unknown camera",
    "未知摄像头"
  ],
  "{value0} логических потоков (модель скрыта браузером)": [
    "{value0} logical threads (model hidden by the browser)",
    "{value0} 个逻辑线程（浏览器隐藏了型号）"
  ],
  "Не удалось подключиться": [
    "Could not connect",
    "无法连接"
  ],
  "Браузер не смог переключить микрофон": [
    "The browser could not switch the microphone",
    "浏览器无法切换麦克风"
  ],
  "Не найдена системная камера": [
    "System camera not found",
    "找不到系统摄像头"
  ],
  "Браузер не смог переключить камеру": [
    "The browser could not switch the camera",
    "浏览器无法切换摄像头"
  ],
  "Не удалось переключить устройство: {message}": [
    "Could not switch device: {message}",
    "无法切换设备：{message}"
  ],
  "Не удалось переключить устройство": [
    "Could not switch device",
    "无法切换设备"
  ],
  "Выбранный микрофон отключён. Временно используется системный микрофон.": [
    "The selected microphone was disconnected. The system microphone is being used temporarily.",
    "所选麦克风已断开连接。暂时使用系统麦克风。"
  ],
  "Выбранная камера отключена. Временно используется другая доступная камера.": [
    "The selected camera was disconnected. Another available camera is being used temporarily.",
    "所选摄像头已断开连接。暂时使用另一台可用摄像头。"
  ],
  "Не удалось восстановить устройство: {message}": [
    "Could not restore device: {message}",
    "无法恢复设备：{message}"
  ],
  "Не удалось восстановить устройство": [
    "Could not restore device",
    "无法恢复设备"
  ],
  "Комната не найдена. Создайте новую или проверьте название.": [
    "Room not found. Create a new room or check the name.",
    "找不到房间。请创建新房间或检查名称。"
  ],
  "Введите пароль студии, чтобы вернуться в свою комнату.": [
    "Enter the studio password to return to your room.",
    "请输入导播台密码以返回您的房间。"
  ],
  "Не удалось проверить доступ. Попробуйте войти снова.": [
    "Could not verify access. Try signing in again.",
    "无法验证访问权限。请尝试重新登录。"
  ],
  "Не удалось открыть студию.": [
    "Could not open the studio.",
    "无法打开导播台。"
  ],
  "Проверка доступа…": [
    "Checking access…",
    "正在检查访问权限…"
  ],
  "Не удалось выйти из студии. Попробуйте снова.": [
    "Could not sign out of the studio. Try again.",
    "无法退出导播台。请重试。"
  ],
  "Не удалось выйти из студии.": [
    "Could not sign out of the studio.",
    "无法退出导播台。"
  ],
  "СТУДИЯ": [
    "STUDIO",
    "导播台"
  ],
  "Войти в существующую": [
    "Join an existing room",
    "进入现有房间"
  ],
  "Создать комнату": [
    "Create room",
    "创建房间"
  ],
  "Вернитесь в свою студию по названию и паролю студии.": [
    "Return to your studio using the room name and studio password.",
    "使用房间名称和导播台密码返回您的导播台。"
  ],
  "Создайте свою студию и пригласите гостей.": [
    "Create your studio and invite guests.",
    "创建您的导播台并邀请嘉宾。"
  ],
  "Новая комната": [
    "New room",
    "新房间"
  ],
  "Название комнаты": [
    "Room name",
    "房间名称"
  ],
  "Пароль студии": [
    "Studio password",
    "导播台密码"
  ],
  "Минимум 8 символов. Сохраните пароль: он нужен для управления вашей комнатой.": [
    "At least 8 characters. Keep this password: you need it to manage your room.",
    "至少 8 个字符。请保存此密码：管理房间时需要使用。"
  ],
  "Пароль гостей (необязательно)": [
    "Guest password (optional)",
    "嘉宾密码（可选）"
  ],
  "Проверка…": [
    "Checking…",
    "正在检查…"
  ],
  "Открыть мою студию": [
    "Open my studio",
    "打开我的导播台"
  ],
  "Создать и открыть студию": [
    "Create and open studio",
    "创建并打开导播台"
  ],
  "ГОСТЬ": [
    "GUEST",
    "嘉宾"
  ],
  "Войти в комнату": [
    "Join room",
    "加入房间"
  ],
  "Введите название комнаты. Затем проверьте камеру и микрофон перед входом.": [
    "Enter the room name. Then check your camera and microphone before joining.",
    "请输入房间名称，然后在加入前检查摄像头和麦克风。"
  ],
  "Войти как гость": [
    "Join as guest",
    "以嘉宾身份加入"
  ],
  "Для камеры и микрофона нужен HTTPS и разрешение браузера. Можно войти с отключёнными устройствами.": [
    "Camera and microphone require HTTPS and browser permission. You can join with devices disabled.",
    "摄像头和麦克风需要 HTTPS 和浏览器授权。您也可以关闭设备后加入。"
  ],
  "Проверьте устройства вручную: {value0}.": [
    "Check devices manually: {value0}.",
    "请手动检查设备：{value0}。"
  ],
  "Не удалось открыть устройства": [
    "Could not open devices",
    "无法打开设备"
  ],
  "Не удалось проверить выход звука": [
    "Could not test audio output",
    "无法测试音频输出"
  ],
  "CastLink · проверка перед эфиром": [
    "CastLink · pre-broadcast check",
    "CastLink · 直播前检查"
  ],
  "Камера отключена ✓": [
    "Camera disabled ✓",
    "摄像头已关闭 ✓"
  ],
  "Войти без камеры": [
    "Join without camera",
    "不使用摄像头加入"
  ],
  "Микрофон отключён ✓": [
    "Microphone disabled ✓",
    "麦克风已关闭 ✓"
  ],
  "Войти без микрофона": [
    "Join without microphone",
    "不使用麦克风加入"
  ],
  "Можно отключить одно или оба устройства. Отключение микрофона не выключает звук студии и участников.": [
    "You can disable either or both devices. Disabling the microphone does not mute studio or participant audio.",
    "您可以关闭其中一个或两个设备。关闭麦克风不会关闭导播台和参与者的声音。"
  ],
  "Микрофон": [
    "Microphone",
    "麦克风"
  ],
  "Говорите в микрофон: шкала показывает реальный сигнал. Звук микрофона не воспроизводится в динамиках.": [
    "Speak into the microphone: the meter shows the actual signal. Microphone audio is not played through the speakers.",
    "请对着麦克风说话：电平表显示实际信号。麦克风声音不会通过扬声器播放。"
  ],
  "Нажмите «Проверить микрофон», затем говорите.": [
    "Click “Test microphone”, then speak.",
    "点击“测试麦克风”，然后说话。"
  ],
  "Усиление микрофона": [
    "Microphone gain",
    "麦克风增益"
  ],
  "Остановить тест микрофона": [
    "Stop microphone test",
    "停止麦克风测试"
  ],
  "Проверить микрофон": [
    "Test microphone",
    "测试麦克风"
  ],
  "Остановить тест звука": [
    "Stop audio test",
    "停止音频测试"
  ],
  "Проверить наушники / динамики": [
    "Test headphones / speakers",
    "测试耳机 / 扬声器"
  ],
  "Проверить устройства": [
    "Check devices",
    "检查设备"
  ],
  "Войти в конференцию": [
    "Join conference",
    "加入会议"
  ],
  "Режим микрофона": [
    "Microphone mode",
    "麦克风模式"
  ],
  "Обычная речь": [
    "Normal speech",
    "普通语音"
  ],
  "Оригинальный звук": [
    "Original sound",
    "原始声音"
  ],
  "Без шумоподавления и автоматического усиления. Используйте наушники, чтобы избежать эха.": [
    "No noise suppression or automatic gain. Use headphones to avoid echo.",
    "不使用降噪或自动增益。请使用耳机以避免回声。"
  ],
  "Переключение микрофона…": [
    "Switching microphone…",
    "正在切换麦克风…"
  ],
  "Не удалось включить камеру. Проверьте выбранное устройство и разрешение браузера.": [
    "Could not enable the camera. Check the selected device and browser permission.",
    "无法开启摄像头。请检查所选设备和浏览器权限。"
  ],
  "Выключить камеру": [
    "Turn camera off",
    "关闭摄像头"
  ],
  "Включить камеру": [
    "Turn camera on",
    "开启摄像头"
  ],
  "Камера": [
    "Camera",
    "摄像头"
  ],
  "Камера выключена": [
    "Camera off",
    "摄像头已关闭"
  ],
  "Не удалось переключить микрофон": [
    "Could not toggle the microphone",
    "无法切换麦克风状态"
  ],
  "Выключить микрофон": [
    "Turn microphone off",
    "关闭麦克风"
  ],
  "Включить микрофон": [
    "Turn microphone on",
    "开启麦克风"
  ],
  "Микрофон выключен": [
    "Microphone off",
    "麦克风已关闭"
  ],
  "Текущий сервер": [
    "Current server",
    "当前服务器"
  ],
  "Локальный сервер": [
    "Local server",
    "本地服务器"
  ],
  "Сервер для подключения гостя": [
    "Guest connection server",
    "嘉宾连接服务器"
  ],
  "Сервер подключения": [
    "Connection server",
    "连接服务器"
  ],
  "Загрузка…": [
    "Loading…",
    "正在加载…"
  ],
  "Сервер": [
    "Server",
    "服务器"
  ],
  "Сервер гостя": [
    "Guest server",
    "嘉宾服务器"
  ],
  "Название комнаты и пароль вводятся на выбранном сервере. Приглашение с текущего сайта туда не переносится.": [
    "Enter the room name and password on the selected server. Invitations from this site are not transferred there.",
    "请在所选服务器上输入房间名称和密码。当前网站的邀请不会转移到该服务器。"
  ],
  "Не удалось открыть сервер": [
    "Could not open the server",
    "无法打开服务器"
  ],
  "Открыть выбранный сервер": [
    "Open selected server",
    "打开所选服务器"
  ],
  "Добавить другой сервер": [
    "Add another server",
    "添加其他服务器"
  ],
  "Название сервера": [
    "Server name",
    "服务器名称"
  ],
  "Моя студия": [
    "My studio",
    "我的导播台"
  ],
  "HTTPS-адрес": [
    "HTTPS address",
    "HTTPS 地址"
  ],
  "Адрес добавлен на эту страницу, но браузер не разрешил сохранить его.": [
    "The address was added to this page, but the browser did not allow saving it.",
    "地址已添加到此页面，但浏览器不允许保存。"
  ],
  "Проверьте адрес": [
    "Check the address",
    "请检查地址"
  ],
  "Сохранить адрес": [
    "Save address",
    "保存地址"
  ],
  "Камера включена": [
    "Camera on",
    "摄像头已开启"
  ],
  "Видео": [
    "Video",
    "视频"
  ],
  "Микрофон включён": [
    "Microphone on",
    "麦克风已开启"
  ],
  "Аудио": [
    "Audio",
    "音频"
  ],
  "Открыть выход": [
    "Open output",
    "打开输出"
  ],
  "Индивидуальная ссылка на видео и аудио участника": [
    "Individual link to participant video and audio",
    "参与者视频和音频的独立链接"
  ],
  "Скопировано": [
    "Copied",
    "已复制"
  ],
  "Копировать URL": [
    "Copy URL",
    "复制链接"
  ],
  "Если у кастера пропадает видео": ["If the caster's video drops out", "如果播主的视频中断"],
  "При нехватке полосы уменьшите лимит камеры. При потере пакетов оператор сервера может включить приём FlexFEC. Для восстановления видео браузер кастера должен отправлять защитные пакеты.": [
    "If bandwidth is low, lower the camera limit. For packet loss, the server operator can enable FlexFEC reception. Video recovery requires the caster’s browser to send repair packets.",
    "如果带宽不足，请降低摄像头码率上限。出现丢包时，服务器管理员可以启用 FlexFEC 接收。播主的浏览器需要发送纠错数据包才能恢复视频。"
  ],
  "Лимит кодировщика камеры для всей комнаты; не постоянный CBR и не полный сетевой трафик": [
    "Camera encoder limit for the entire room; not constant CBR or total network traffic",
    "整个房间的摄像头编码器限制；并非固定 CBR 或总网络流量"
  ],
  "Лимит камеры": [
    "Camera limit",
    "摄像头限制"
  ],
  "Битрейт участника {name}": [
    "Participant bitrate: {name}",
    "参与者码率：{name}"
  ],
  "Мбит/с": ["Mbps", "兆比特/秒"],
  "Видео карточки": ["Preview video", "预览视频"],
  "Аудио студии": ["Studio audio", "演播室音频"],
  "Приём камеры в карточке студии": ["Camera reception in the studio preview", "演播室预览摄像头接收"],
  "Приём микрофона в студии": ["Microphone reception in the studio", "演播室麦克风接收"],
  "кбит/с": [
    "kbps",
    "千比特/秒"
  ],
  "Экран участника": [
    "Participant screen",
    "参与者屏幕"
  ],
  "Отдельный input для vMix / Browser Source": [
    "Separate input for vMix / Browser Source",
    "用于 vMix / Browser Source 的独立输入"
  ],
  "Открыть экран": [
    "Open screen",
    "打开屏幕"
  ],
  "Копировать URL экрана": [
    "Copy screen URL",
    "复制屏幕链接"
  ],
  "Устройства и качество соединения": [
    "Devices and connection quality",
    "设备和连接质量"
  ],
  "Сведения об участнике {name}": [
    "Participant details: {name}",
    "参与者信息：{name}"
  ],
  "Разрешение": [
    "Resolution",
    "分辨率"
  ],
  "Приём камеры · факт": [
    "Camera received · actual",
    "摄像头接收 · 实际"
  ],
  "В комнату · факт": [
    "To room · actual",
    "发往房间 · 实测"
  ],
  "Измеренная отправка камеры в комнату, включая все видеослои; без аудио": [
    "Measured camera upload to the room, including all video layers; excludes audio",
    "摄像头发送到房间的实测码率，包含所有视频层；不含音频"
  ],
  "{bitrateKbps} кбит/с": [
    "{bitrateKbps} kbps",
    "{bitrateKbps} 千比特/秒"
  ],
  "Сеть": [
    "Network",
    "网络"
  ],
  "ОС": [
    "OS",
    "操作系统"
  ],
  "мс": [
    "ms",
    "毫秒"
  ],
  "Потери / Аудио": [
    "Loss / Audio",
    "丢包 / 音频"
  ],
  "пак. /": [
    "pkts /",
    "包 /"
  ],
  "Гости": [
    "Guests",
    "嘉宾"
  ],
  "Мониторинг гостей меняется только в этой студии. Громкость и выключение видео не влияют на эфир, других гостей и выходы vMix.": [
    "Guest monitoring changes affect only this studio. Volume and video switches do not affect the broadcast, other guests or vMix outputs.",
    "嘉宾监听更改仅对当前导播台生效。音量和视频开关不影响直播、其他嘉宾或 vMix 输出。"
  ],
  "Подключённых гостей пока нет.": [
    "No guests connected yet.",
    "尚无嘉宾连接。"
  ],
  "Гость": [
    "Guest",
    "嘉宾"
  ],
  "Перевести в комнату…": [
    "Move to room…",
    "转移到房间…"
  ],
  "Перевести": [
    "Move",
    "转移"
  ],
  "Отключить гостя": [
    "Disconnect guest",
    "断开嘉宾连接"
  ],
  "↻ Обновить": [
    "↻ Refresh",
    "↻ 刷新"
  ],
  "Открыть": [
    "Open",
    "打开"
  ],
  "Нет доступа к устройствам": [
    "Device access denied",
    "无法访问设备"
  ],
  "Не удалось переключить вывод звука": [
    "Could not switch audio output",
    "无法切换音频输出"
  ],
  "Камера · захват изображения": [
    "Camera · image capture",
    "摄像头 · 图像采集"
  ],
  "Системная камера": [
    "System camera",
    "系统摄像头"
  ],
  "Микрофон · захват звука": [
    "Microphone · audio capture",
    "麦克风 · 音频采集"
  ],
  "Системный микрофон": [
    "System microphone",
    "系统麦克风"
  ],
  "Наушники / динамики · вывод звука": [
    "Headphones / speakers · audio output",
    "耳机 / 扬声器 · 音频输出"
  ],
  "Наушники / динамики": [
    "Headphones / speakers",
    "耳机 / 扬声器"
  ],
  "Разрешите доступ к камере и микрофону, чтобы увидеть названия устройств.": [
    "Allow camera and microphone access to see device names.",
    "请允许访问摄像头和麦克风以查看设备名称。"
  ],
  "Не удалось переключить вывод:": [
    "Could not switch output:",
    "无法切换输出："
  ],
  "Выбор наушников не поддерживается этим браузером.": [
    "Headphone selection is not supported by this browser.",
    "此浏览器不支持选择耳机。"
  ],
  "Обновить список устройств": [
    "Refresh device list",
    "刷新设备列表"
  ],
  "На весь экран / свернуть": [
    "Full screen / exit full screen",
    "全屏 / 退出全屏"
  ],
  "На весь экран: {value0}": [
    "Full screen: {value0}",
    "全屏：{value0}"
  ],
  "Ожидание эфира студии…": [
    "Waiting for the studio broadcast…",
    "正在等待导播台直播…"
  ],
  "Открыть чат": [
    "Open chat",
    "打开聊天"
  ],
  "Чат": [
    "Chat",
    "聊天"
  ],
  "Кнопка показа экрана позволяет выбрать экран или окно приложения. Чтобы передать звук, включите его в диалоге браузера, если такая настройка доступна.": [
    "The screen sharing button lets you select a screen or application window. To share audio, enable it in the browser dialog if that option is available.",
    "屏幕共享按钮允许您选择屏幕或应用窗口。如需共享音频，请在浏览器对话框中启用该选项（若可用）。"
  ],
  "Не удалось отправить сообщение. Попробуйте ещё раз.": [
    "Could not send the message. Try again.",
    "无法发送消息。请重试。"
  ],
  "Чат комнаты": [
    "Room chat",
    "房间聊天"
  ],
  "Закрыть чат": [
    "Close chat",
    "关闭聊天"
  ],
  "Закрыть": [
    "Close",
    "关闭"
  ],
  "Сообщение": [
    "Message",
    "消息"
  ],
  "Сообщение…": [
    "Message…",
    "消息…"
  ],
  "Отправить": [
    "Send",
    "发送"
  ],
  "Демонстрация экрана недоступна в этом браузере. На Android Chrome веб-версия не поддерживает захват экрана.": [
    "Screen sharing is unavailable in this browser. The web version does not support screen capture in Android Chrome.",
    "此浏览器无法使用屏幕共享。网页版不支持在 Android Chrome 中采集屏幕。"
  ],
  "Выбор экрана отменён или браузер не разрешил захват.": [
    "Screen selection was cancelled or the browser denied capture permission.",
    "屏幕选择已取消，或浏览器未允许采集。"
  ],
  "Не удалось включить показ экрана": [
    "Could not start screen sharing",
    "无法开始屏幕共享"
  ],
  "Демонстрация экрана не поддерживается этим браузером": [
    "Screen sharing is not supported by this browser",
    "此浏览器不支持屏幕共享"
  ],
  "Остановить показ экрана": [
    "Stop screen sharing",
    "停止屏幕共享"
  ],
  "Демонстрация экрана": [
    "Screen sharing",
    "屏幕共享"
  ],
  "Показать экран / приложение": [
    "Share screen / application",
    "共享屏幕 / 应用"
  ],
  "Подключаем…": [
    "Connecting…",
    "正在连接…"
  ],
  "Экран: выкл.": [
    "Screen: off",
    "屏幕：关闭"
  ],
  "Экран": [
    "Screen",
    "屏幕"
  ],
  "Этот браузер не умеет захватывать экран через веб-страницу. На Android Chrome используйте другой способ передачи экрана; на компьютере откройте CastLink в Chrome/Edge.": [
    "This browser cannot capture the screen from a web page. On Android Chrome, use another screen sharing method; on a computer, open CastLink in Chrome/Edge.",
    "此浏览器无法通过网页采集屏幕。在 Android Chrome 中请使用其他屏幕共享方式；在电脑上请使用 Chrome/Edge 打开 CastLink。"
  ],
  "В диалоге браузера выберите экран, окно приложения или вкладку. Для звука включите «Поделиться звуком», если такая настройка доступна.": [
    "In the browser dialog, select a screen, application window or tab. Enable “Share audio” if that option is available.",
    "请在浏览器对话框中选择屏幕、应用窗口或标签页。如有“共享音频”选项，请将其开启。"
  ],
  "Показ экрана недоступен в этом браузере": [
    "Screen sharing is unavailable in this browser",
    "此浏览器无法使用屏幕共享"
  ],
  "Не удалось получить список устройств вывода": [
    "Could not retrieve audio output devices",
    "无法获取音频输出设备列表"
  ],
  "Не удалось выбрать выход звука. Проверьте подключение устройства и разрешения браузера.": [
    "Could not select audio output. Check the device connection and browser permissions.",
    "无法选择音频输出。请检查设备连接和浏览器权限。"
  ],
  "Вывод звука": [
    "Audio output",
    "音频输出"
  ],
  "Системное устройство": [
    "System device",
    "系统设备"
  ],
  "Динамики / наушники": [
    "Speakers / headphones",
    "扬声器 / 耳机"
  ],
  "В этом браузере выход выбирается в настройках системы.": [
    "In this browser, select the output in system settings.",
    "在此浏览器中，请通过系统设置选择输出。"
  ],
  "Измерение уровня недоступно в этом браузере.": [
    "Level measurement is unavailable in this browser.",
    "此浏览器无法测量电平。"
  ],
  "Нет сигнала": [
    "No signal",
    "无信号"
  ],
  "Управление Studio Return": [
    "Studio Return controls",
    "Studio Return 控制"
  ],
  "Гости могут видеть только студию": [
    "Guests can only see the studio",
    "嘉宾只能看到导播台"
  ],
  "Остановить проверку": [
    "Stop check",
    "停止检查"
  ],
  "Проверить Studio Return": [
    "Check Studio Return",
    "检查 Studio Return"
  ],
  "Завершить эфир": [
    "End broadcast",
    "结束直播"
  ],
  "Начать эфир": [
    "Start broadcast",
    "开始直播"
  ],
  "По ссылке /watch": [
    "Via /watch link",
    "通过 /watch 链接"
  ],
  "В комнату": [
    "To the room",
    "发送到房间"
  ],
  "{videoKbps} кбит/с": [
    "{videoKbps} kbps",
    "{videoKbps} 千比特/秒"
  ],
  "Исходящий поток студии": [
    "Studio outgoing stream",
    "导播台出站流"
  ],
  "Измерения": [
    "Measurements",
    "测量数据"
  ],
  "Источник измерений потока": [
    "Stream measurement source",
    "流测量来源"
  ],
  "Авто": [
    "Auto",
    "自动"
  ],
  "Измерено · В комнату:": [
    "Measured · To the room:",
    "实测 · 发送到房间："
  ],
  "· По ссылке /watch:": [
    "· Via /watch link:",
    "· 通过 /watch 链接："
  ],
  "График:": [
    "Chart:",
    "图表："
  ],
  " · Авто": [
    " · Auto",
    " · 自动"
  ],
  "Измеренный видеобитрейт основной комнаты: 0 кбит/с.": [
    "Measured primary room video bitrate: 0 kbps.",
    "主房间视频实测码率：0 千比特/秒。"
  ],
  "Частота кадров": [
    "Frame rate",
    "帧率"
  ],
  "Измеренный видеобитрейт": [
    "Measured video bitrate",
    "实测视频码率"
  ],
  "Аудиобитрейт": [
    "Audio bitrate",
    "音频码率"
  ],
  "{audioKbps} кбит/с": [
    "{audioKbps} kbps",
    "{audioKbps} 千比特/秒"
  ],
  "Видеобитрейт: последние 60 замеров, шкала до 25 000 кбит/с": ["Video bitrate: last 60 samples, scale up to 25,000 kbps", "视频码率：最近60次测量，刻度上限25,000 kbps"],
  "Видеобитрейт за последние 2 минуты, шкала до 25 000 кбит/с": [
    "Video bitrate over the last 2 minutes, scale up to 25,000 kbps",
    "最近 2 分钟的视频码率，刻度上限 25,000 千比特/秒"
  ],
  ", сумма видеослоёв · каждый поток отдельно · каждые 2 сек · последние 2 мин": [
    ", sum of video layers · each stream separately · every 2 sec · last 2 min",
    "，视频层总和 · 每个流分别计算 · 每 2 秒 · 最近 2 分钟"
  ],
  "Текущий видеобитрейт {videoKbps} килобит в секунду": [
    "Current video bitrate: {videoKbps} kilobits per second",
    "当前视频码率：每秒 {videoKbps} 千比特"
  ],
  "Частота кадров студии": [
    "Studio frame rate",
    "导播台帧率"
  ],
  "Общий лимит видеобитрейта (эфир и ссылка)": [
    "Total video bitrate limit (broadcast and link)",
    "视频总码率限制（直播和链接）"
  ],
  "Лимит каждого потока отдельно: Studio Return и /watch. При зрителях суммарный видеотрафик может достигать удвоенного лимита.": [
    "The limit applies separately to Studio Return and /watch. With viewers, total video traffic may reach twice the limit.",
    "此限制分别应用于 Studio Return 和 /watch。有观众时，总视频流量可能达到限制的两倍。"
  ],
  "Связь с панелью:": [
    "Panel connection:",
    "面板连接："
  ],
  "Продление управления:": [
    "Control renewal:",
    "控制权限续期："
  ],
  "Видеокодек": [
    "Video codec",
    "视频编解码器"
  ],
  "Видеокодек студии": [
    "Studio video codec",
    "导播台视频编解码器"
  ],
  "H.264 (по умолчанию)": ["H.264 (default)", "H.264（默认）"],
  "Несколько слоёв (SVC)": ["Multiple layers (SVC)", "多层（SVC）"],
  "AV1 (по умолчанию)": ["AV1 (default)", "AV1（默认）"],
  "VP8 (по умолчанию)": [
    "VP8 (default)",
    "VP8（默认）"
  ],
  "Поток основной студии": [
    "Primary studio stream",
    "主导播台流"
  ],
  "Режим видеопотока студии": [
    "Studio video stream mode",
    "导播台视频流模式"
  ],
  "Несколько слоёв (AV1 SVC)": [
    "Multiple layers (AV1 SVC)",
    "多层（AV1 SVC）"
  ],
  "Simulcast (по умолчанию)": [
    "Simulcast (default)",
    "Simulcast（默认）"
  ],
  "Один видеопоток": [
    "Single video stream",
    "单一视频流"
  ],
  "Кодек и режим меняются в OFF AIR. Один слой уменьшает нагрузку; /watch передаётся без дополнительных пространственных слоёв. H264 и AV1 не гарантируют аппаратное ускорение. Для AV1 нужна поддержка у отправителя и зрителей.": [
    "Change the codec and mode while OFF AIR. A single layer reduces load; /watch uses no extra spatial layers. H264 and AV1 do not guarantee hardware acceleration. AV1 requires support from the sender and viewers.",
    "请在 OFF AIR 状态下更改编解码器和模式。单层可减少负载；/watch 不使用额外空间层。H264 和 AV1 不保证硬件加速。AV1 需要发送端和观众端支持。"
  ],
  "Не удалось получить настройки гостя": [
    "Could not retrieve guest settings",
    "无法获取嘉宾设置"
  ],
  "Гость получил команду, но не завершил смену кодека или не отправил результат.": ["The guest received the command but did not complete the codec change or return the result.", "嘉宾已收到命令，但未完成编解码器更改或未返回结果。"],
  "Гость не подтвердил получение команды смены кодека.": ["The guest did not confirm receipt of the codec change command.", "嘉宾未确认收到编解码器更改命令。"],
  "Гость меняет кодек и проверяет исходящие кадры…": ["Guest is changing the codec and checking outgoing frames…", "嘉宾正在更改编解码器并检查发送的帧…"],
  "Ожидаем получения команды гостем…": ["Waiting for the guest to receive the command…", "正在等待嘉宾接收命令…"],
  "Нет подтверждения доставки. Повторяем через HTTPS…": ["Delivery not confirmed. Retrying over HTTPS…", "尚未确认送达，正在通过 HTTPS 重试…"],
  "Гость не подтвердил команду. Можно повторить.": [
    "The guest did not confirm the command. You can retry.",
    "嘉宾未确认命令。您可以重试。"
  ],
  "Не удалось получить настройки": [
    "Could not retrieve settings",
    "无法获取设置"
  ],
  "Не удалось отправить команду": [
    "Could not send the command",
    "无法发送命令"
  ],
  "Звук гостя": [
    "Guest audio",
    "嘉宾音频"
  ],
  "Режим микрофона {name}": [
    "Microphone mode: {name}",
    "麦克风模式：{name}"
  ],
  "Шумоподавление": [
    "Noise suppression",
    "降噪"
  ],
  "Маршрут гостя": [
    "Guest route",
    "嘉宾路由"
  ],
  "Маршрут подключения {name}": [
    "Connection route: {name}",
    "连接路由：{name}"
  ],
  "Автоматически": [
    "Automatic",
    "自动"
  ],
  "Обычный": [
    "Normal",
    "普通"
  ],
  "Запасной TURN": [
    "Backup TURN",
    "备用 TURN"
  ],
  "Ожидаем подтверждение гостя…": [
    "Waiting for guest confirmation…",
    "正在等待嘉宾确认…"
  ],
  "Переподключение…": [
    "Reconnecting…",
    "正在重新连接…"
  ],
  "Гость отключён. Показаны последние подтверждённые настройки.": [
    "Guest disconnected. Showing the last confirmed settings.",
    "嘉宾已断开连接。显示最后确认的设置。"
  ],
  "Настройки подтверждены гостем.": [
    "Settings confirmed by the guest.",
    "嘉宾已确认设置。"
  ],
  "Ожидаем состояние гостя…": [
    "Waiting for guest state…",
    "正在等待嘉宾状态…"
  ],
  "Шумоподавление включено на микрофоне гостя.": [
    "Noise suppression is enabled on the guest microphone.",
    "嘉宾麦克风已开启降噪。"
  ],
  "Шумоподавление выключено.": [
    "Noise suppression is off.",
    "降噪已关闭。"
  ],
  "Обработка применится при включении микрофона.": [
    "Processing will be applied when the microphone is enabled.",
    "处理将在麦克风开启时应用。"
  ],
  "Браузер гостя не подтвердил состояние шумоподавления.": [
    "The guest browser did not confirm the noise suppression state.",
    "嘉宾浏览器未确认降噪状态。"
  ],
  "Для оригинального звука гостю нужны наушники.": [
    "The guest needs headphones for original sound.",
    "使用原始声音时，嘉宾需要佩戴耳机。"
  ],
  "TURN через TLS:443.": [
    "TURN over TLS:443.",
    "TURN 通过 TLS:443。"
  ],
  "TURN через UDP; сеть должна пропускать UDP.": [
    "TURN over UDP; the network must allow UDP.",
    "TURN 通过 UDP；网络必须允许 UDP。"
  ],
  "Смена маршрута переподключает гостя.": [
    "Changing the route reconnects the guest.",
    "更改路由会使嘉宾重新连接。"
  ],
  "Подключение {name}": [
    "Connecting {name}",
    "正在连接 {name}"
  ],
  "Закрыть сообщение": [
    "Dismiss message",
    "关闭消息"
  ],
  "Камера основной студии": [
    "Primary studio camera",
    "主导播台摄像头"
  ],
  "Микрофон основной студии": [
    "Primary studio microphone",
    "主导播台麦克风"
  ],
  "Динамики / наушники основной студии": [
    "Primary studio speakers / headphones",
    "主导播台扬声器 / 耳机"
  ],
  "Устройства основной студии": [
    "Primary studio devices",
    "主导播台设备"
  ],
  "Устройство недоступно": [
    "Device unavailable",
    "设备不可用"
  ],
  "Выберите устройство": [
    "Select device",
    "选择设备"
  ],
  "Это устройства компьютера основной студии. Для смены камеры и микрофона выключите эфир.": [
    "These are devices on the primary studio computer. Turn off the broadcast before changing the camera or microphone.",
    "这些是主导播台电脑上的设备。请关闭直播后再更换摄像头或麦克风。"
  ],
  "Основная студия не подключена.": [
    "The primary studio is not connected.",
    "主导播台尚未连接。"
  ],
  "Ожидаем список устройств. Разрешите доступ к ним в основной студии.": [
    "Waiting for the device list. Allow device access in the primary studio.",
    "正在等待设备列表。请在主导播台允许设备访问。"
  ],
  "Основная студия применяет выбор…": [
    "The primary studio is applying the selection…",
    "主导播台正在应用所选设备…"
  ],
  "Захват выбранной камеры и микрофона начнётся при включении проверки Studio Return.": [
    "The selected camera and microphone will start capturing when the Studio Return check is enabled.",
    "启用 Studio Return 检查时，将开始采集所选摄像头和麦克风。"
  ],
  "{title} не включено": [
    "{title} is not enabled",
    "{title}尚未开启"
  ],
  "Видео скрыто у вас": [
    "Video is hidden for you",
    "视频已对您隐藏"
  ],
  "Экран / приложение": [
    "Screen / application",
    "屏幕 / 应用"
  ],
  "Звук {name} только у меня": [
    "Audio from {name} only for me",
    "仅为我播放 {name} 的音频"
  ],
  "Звук вкл.": [
    "Audio on",
    "音频开启"
  ],
  "Звук выкл.": [
    "Audio off",
    "音频关闭"
  ],
  "Видео {name} только у меня": [
    "Video from {name} only for me",
    "仅为我显示 {name} 的视频"
  ],
  "Видео вкл.": [
    "Video on",
    "视频开启"
  ],
  "Видео выкл.": [
    "Video off",
    "视频关闭"
  ],
  "Громкость": [
    "Volume",
    "音量"
  ],
  "Громкость {name} только у меня": [
    "Volume for {name} only for me",
    "仅调整我听到的 {name} 的音量"
  ],
  "Нет соединения с комнатой. Повторите подключение.": [
    "Not connected to the room. Connect again.",
    "尚未连接房间。请重新连接。"
  ],
  "Камера не опубликовалась. Проверьте разрешение браузера и выбранное устройство, затем повторите.": [
    "The camera did not publish. Check browser permission and the selected device, then retry.",
    "摄像头未能发布。请检查浏览器权限和所选设备，然后重试。"
  ],
  "Не удалось выключить камеру. Повторите действие.": [
    "Could not turn the camera off. Try again.",
    "无法关闭摄像头。请重试。"
  ],
  "Голосовая связь отменена": [
    "Talkback cancelled",
    "语音通话已取消"
  ],
  "Выбранный участник уже отключился": [
    "The selected participant has disconnected",
    "所选参与者已断开连接"
  ],
  "Не удалось получить доступ для голосовой связи": [
    "Could not get talkback access",
    "无法获取语音通话权限"
  ],
  "Выбранный участник изменился": [
    "The selected participant has changed",
    "所选参与者已更改"
  ],
  "Приватная голосовая связь": [
    "Private talkback",
    "私人语音通话"
  ],
  "Не удалось начать голосовую связь": [
    "Could not start talkback",
    "无法开始语音通话"
  ],
  "Не удалось изменить камеру": [
    "Could not change the camera",
    "无法更改摄像头"
  ],
  "Голосовая связь": [
    "Talkback",
    "语音通话"
  ],
  "Микрофон передаёт звук только выбранным участникам. Камера публикуется отдельно в комнате.": [
    "The microphone sends audio only to selected participants. The camera is published separately in the room.",
    "麦克风仅向所选参与者发送音频。摄像头在房间中单独发布。"
  ],
  "Кому говорить": [
    "Talk to",
    "通话对象"
  ],
  "Всем в комнате": [
    "Everyone in the room",
    "房间内所有人"
  ],
  "гость": [
    "guest",
    "嘉宾"
  ],
  "администратор": [
    "administrator",
    "管理员"
  ],
  "модератор": [
    "moderator",
    "主持人"
  ],
  "Микрофон голосовой связи": [
    "Talkback microphone",
    "语音通话麦克风"
  ],
  "Завершить разговор": [
    "End conversation",
    "结束通话"
  ],
  "Говорить всем": [
    "Talk to everyone",
    "向所有人讲话"
  ],
  "Говорить приватно": [
    "Talk privately",
    "私人通话"
  ],
  "Камера панели": [
    "Panel camera",
    "面板摄像头"
  ],
  "Переключаем камеру…": [
    "Switching camera…",
    "正在切换摄像头…"
  ],
  "Выключить камеру в комнате": [
    "Turn camera off in the room",
    "关闭房间中的摄像头"
  ],
  "Включить камеру в комнате": [
    "Turn camera on in the room",
    "开启房间中的摄像头"
  ],
  "Моя камера в комнате": [
    "My camera in the room",
    "我在房间中的摄像头"
  ],
  "Камера включена и опубликована в комнате. Здесь показан ваш предпросмотр.": [
    "Camera enabled and published in the room. Your preview is shown here.",
    "摄像头已开启并发布到房间。此处显示您的预览。"
  ],
  "Вы говорите участникам комнаты.": [
    "You are talking to room participants.",
    "您正在向房间参与者讲话。"
  ],
  "Приватный разговор: {value0}.": [
    "Private conversation: {value0}.",
    "私人通话：{value0}。"
  ],
  "Устройства управляются основной студией. Звук опубликованного эфира слышен только у вас.": [
    "Devices are controlled by the primary studio. Only you hear the published broadcast audio.",
    "设备由主导播台控制。已发布的直播音频仅由您收听。"
  ],
  "Не слушать студию": [
    "Stop listening to studio",
    "停止收听导播台"
  ],
  "Слушать студию": [
    "Listen to studio",
    "收听导播台"
  ],
  "Видео основной студии только у меня": [
    "Primary studio video only for me",
    "仅为我显示主导播台视频"
  ],
  "Личная громкость": [
    "Personal volume",
    "个人音量"
  ],
  "Личная громкость Studio Return": [
    "Personal Studio Return volume",
    "个人 Studio Return 音量"
  ],
  "15 минут": [
    "15 minutes",
    "15 分钟"
  ],
  "1 час": [
    "1 hour",
    "1 小时"
  ],
  "6 часов": [
    "6 hours",
    "6 小时"
  ],
  "12 часов": [
    "12 hours",
    "12 小时"
  ],
  "24 часа": [
    "24 hours",
    "24 小时"
  ],
  "Модератор": [
    "Moderator",
    "主持人"
  ],
  "Выход vMix": [
    "vMix output",
    "vMix 输出"
  ],
  "Монитор": [
    "Monitor",
    "监听"
  ],
  "Не удалось выгрузить аудиоисторию. Повторите после обновления статистики.": [
    "Could not export audio history. Retry after refreshing statistics.",
    "无法导出音频历史记录。请刷新统计后重试。"
  ],
  "Сервер не продолжил аудиоисторию": [
    "The server did not continue the audio history",
    "服务器未继续提供音频历史记录"
  ],
  "Подготовлено замеров аудио: {value0}…": [
    "Audio samples prepared: {value0}…",
    "已准备音频测量数据：{value0} 条…"
  ],
  "Аудиоистория выгружена: {value0} замеров за выбранный период и фильтры.": [
    "Audio history exported: {value0} samples for the selected period and filters.",
    "音频历史记录已导出：所选时段和筛选条件下共 {value0} 条测量数据。"
  ],
  "Выгружена часть истории: {value0} замеров. Достигнут лимит файла; выберите отдельную сессию или более короткий период для полной выгрузки.": [
    "Partial history exported: {value0} samples. File limit reached; select one session or a shorter period for a complete export.",
    "已导出部分历史记录：{value0} 条测量数据。已达到文件限制；请选择单个会话或更短的时段以完整导出。"
  ],
  "Не удалось выгрузить замеры. Повторите после обновления статистики.": [
    "Could not export measurements. Retry after refreshing statistics.",
    "无法导出测量数据。请刷新统计后重试。"
  ],
  "Все соединения комнаты": [
    "All room connections",
    "房间所有连接"
  ],
  "Ошибка выгрузки": [
    "Export error",
    "导出错误"
  ],
  "Статистика временно недоступна. Повторяем запрос…": [
    "Statistics are temporarily unavailable. Retrying…",
    "统计暂时不可用。正在重试…"
  ],
  "Ошибка загрузки": [
    "Loading error",
    "加载错误"
  ],
  "Статистика соединений": [
    "Connection statistics",
    "连接统计"
  ],
  "Комната «": [
    "Room “",
    "房间“"
  ],
  "». Замеры клиентов и детальная выгрузка — каждые 2 секунды; обзорные графики обновляются каждые 15 секунд.": [
    "”. Client measurements and detailed exports every 2 seconds; overview charts refresh every 15 seconds.",
    "”。客户端测量和详细导出数据每 2 秒采集一次；概览图表每 15 秒刷新一次。"
  ],
  "Период статистики": [
    "Statistics period",
    "统计时段"
  ],
  "Прошедший день (МСК, UTC+3)": [
    "Past day (Moscow, UTC+3)",
    "过去日期（莫斯科时间，UTC+3）"
  ],
  "Текущая история": [
    "Current history",
    "当前历史记录"
  ],
  "Роль": [
    "Role",
    "角色"
  ],
  "Все роли": [
    "All roles",
    "所有角色"
  ],
  "Участник": [
    "Participant",
    "参与者"
  ],
  "Все участники": [
    "All participants",
    "所有参与者"
  ],
  "Сессия": [
    "Session",
    "会话"
  ],
  "Все сессии выборки": [
    "All sampled sessions",
    "所有采样会话"
  ],
  "Не удалось очистить список": [
    "Could not clear the list",
    "无法清空列表"
  ],
  "Ошибка очистки": [
    "Clear failed",
    "清空失败"
  ],
  "Очистка…": [
    "Clearing…",
    "正在清空…"
  ],
  "Сбросить отключившихся": [
    "Reset disconnected entries",
    "重置已断开连接的记录"
  ],
  "Скачать наглядный отчёт": [
    "Download visual report",
    "下载可视化报告"
  ],
  "Графики → CSV": [
    "Charts → CSV",
    "图表 → CSV"
  ],
  "Участники и потоки → CSV": [
    "Participants and streams → CSV",
    "参与者和流 → CSV"
  ],
  "Участники → CSV": ["Participants → CSV", "参与者 → CSV"],
  "Сессии и потоки → CSV": ["Sessions and streams → CSV", "会话和流 → CSV"],
  "Участников в выборке": ["Participants in selection", "所选范围内的参与者"],
  "Повторные сессии": ["Additional sessions", "额外会话"],
  "Сетевые переподключения": ["Network reconnection cycles", "网络重连周期"],
  "Участники и сессии": ["Participants and sessions", "参与者和会话"],
  "Сессий в выборке": ["Sessions in selection", "所选范围内的会话"],
  "Участник определяется по ID и роли. Повторные сессии — дополнительные сессии в выборке, включая перезагрузки и параллельные вкладки. Это не число сетевых сбоев. Сетевые переподключения — циклы восстановления связи с начала выбранных сессий, в том числе до выбранного периода. Счётчики старых клиентов могут быть неточными.": [
    "Participants are grouped by ID and role. Additional sessions include reloads and parallel tabs within the selection; they are not a count of network failures. Network reconnections count recovery cycles since the selected sessions began, including before the selected period. Older clients may have inaccurate counters.",
    "参与者按 ID 和角色分组。额外会话包括所选范围内的页面刷新和并行标签页，不等于网络故障次数。网络重连统计从所选会话开始的恢复周期，也包括所选时间段之前的周期。旧客户端的计数可能不准确。"
  ],
  "История аудио → CSV": [
    "Audio history → CSV",
    "音频历史记录 → CSV"
  ],
  "Сброс очищает список завершённых подключений. Активные участники и история графиков сохраняются. CSV открывается в Excel. Наглядный HTML-отчёт с графиками открывается в браузере без интернета. Старые замеры не дополняются вымышленными значениями.": [
    "Reset clears completed connections. Active participants and chart history are retained. CSV opens in Excel. The visual HTML report with charts opens in a browser offline. Missing values are not invented for old measurements.",
    "重置会清除已结束的连接列表。活跃参与者和图表历史记录将保留。CSV 可在 Excel 中打开。含图表的 HTML 可视化报告可在浏览器中离线打开。旧测量数据不会被填入虚构值。"
  ],
  "Входящие — от сервера к клиентам. Исходящие — от клиентов к серверу. Для всех соединений битрейты суммируются, RTT, jitter и потери усредняются. Пропуски — нет замеров.": [
    "Incoming: server to clients. Outgoing: clients to server. Across all connections, bitrates are summed; RTT, jitter and loss are averaged. Gaps mean no measurements.",
    "入站：从服务器到客户端。出站：从客户端到服务器。所有连接的码率相加，RTT、抖动和丢包取平均值。缺口表示没有测量数据。"
  ],
  "История аудио содержит каждый сохранённый замер с точным временем UTC, потерями, concealment, jitter buffer и состоянием воспроизведения выхода. По умолчанию история хранится 30 дней: прошедшие часы сжимаются без потери двухсекундных замеров, без записи аудио и видео. Общий лимит диска может сократить доступный период; уже удалённые старые дни восстановить невозможно. Старые клиенты не передают новые поля. Отсутствие прироста samples и нулевой уровень не доказывают обрыв: возможны тишина и DTX.": [
    "Audio history contains every stored sample with exact UTC time, loss, concealment, jitter buffer and output playback state. The default retention is 30 days: past hours are compressed without losing two-second samples, and no audio or video is recorded. The total disk limit may shorten the available period; deleted days cannot be restored. Older clients do not send new fields. No sample growth and zero level do not prove disconnection: silence and DTX are possible.",
    "音频历史记录包含每条已保存的测量数据及其精确 UTC 时间、丢包、丢包补偿、抖动缓冲区和输出播放状态。默认保留 30 天：过去小时的数据会压缩，但保留每两秒的测量数据，不录制音频或视频。总磁盘限制可能缩短可用时段；已删除的旧日期无法恢复。旧客户端不会发送新字段。samples 没有增长且电平为零并不能证明断线：也可能是静音或 DTX。"
  ],
  "Загружаем историю…": [
    "Loading history…",
    "正在加载历史记录…"
  ],
  "Свежие замеры в конце выборки": [
    "Fresh samples at the end of the selection",
    "所选时段末尾的最新测量数据"
  ],
  "Сейчас передают замеры": [
    "Sending measurements now",
    "当前正在发送测量数据"
  ],
  "Соединений в выборке": [
    "Connections in the selection",
    "所选范围内的连接"
  ],
  "История в выбранном периоде": [
    "History in the selected period",
    "所选时段的历史记录"
  ],
  "Ещё нет данных": [
    "No data yet",
    "暂无数据"
  ],
  "Лимит хранения:": [
    "Retention limit:",
    "保留限制："
  ],
  "дней /": [
    "days /",
    "天 /"
  ],
  "МиБ на сервере. Самый ранний сохранённый час комнаты:": [
    "MiB on the server. Earliest retained room hour:",
    "MiB（服务器）。房间最早保留的小时："
  ],
  " МСК": [
    " Moscow time",
    " 莫斯科时间"
  ],
  "Выбран день {historyDay} по МСК; время графиков — по часовому поясу браузера, CSV — UTC.": [
    "Selected day {historyDay} in Moscow time; chart times use the browser time zone, CSV uses UTC.",
    "所选日期 {historyDay} 按莫斯科时间计算；图表使用浏览器时区，CSV 使用 UTC。"
  ],
  "Графики — по часовому поясу браузера, CSV — UTC.": [
    "Chart times use the browser time zone; CSV uses UTC.",
    "图表使用浏览器时区；CSV 使用 UTC。"
  ],
  "Аудио за выбранный период": [
    "Audio for the selected period",
    "所选时段的音频"
  ],
  "Замеров аудио:": [
    "Audio samples:",
    "音频测量数据："
  ],
  ". С потерями:": [
    ". With loss:",
    "。含丢包："
  ],
  "; с concealment:": [
    "; with concealment:",
    "；含丢包补偿："
  ],
  "; без прироста принятых samples:": [
    "; without received sample growth:",
    "；接收 samples 未增长："
  ],
  ". Замеров с паузой, ошибкой или отсутствием подписки:": [
    ". Samples with pause, error or no subscription:",
    "。暂停、错误或无订阅的测量数据："
  ],
  ". Попыток восстановления по счётчикам сессий:": [
    ". Recovery attempts from session counters:",
    "。会话计数器记录的恢复尝试："
  ],
  "Это числа замеров, а не отдельных происшествий. Счётчики восстановления накоплены с начала сессии и могут включать попытки до выбранного периода. Для разбора выберите роль «Выход vMix», участника и сессию, затем скачайте историю аудио.": [
    "These are sample counts, not individual incidents. Recovery counters accumulate from the start of the session and may include attempts before the selected period. To investigate, select “vMix output”, a participant and a session, then download audio history.",
    "这些数字是测量数据条数，并非独立事件数。恢复计数器从会话开始时累积，可能包括所选时段之前的尝试。如需分析，请选择“vMix 输出”、参与者和会话，然后下载音频历史记录。"
  ],
  "Замеров пока нет. Подключите гостя или выход vMix. История сохраняется на сервере и начинает накапливаться после обновления клиентов.": [
    "No measurements yet. Connect a guest or vMix output. History is stored on the server and starts accumulating after clients update.",
    "暂无测量数据。请连接嘉宾或 vMix 输出。历史记录保存在服务器上，并在客户端更新后开始累积。"
  ],
  "Битрейт": [
    "Bitrate",
    "码率"
  ],
  "Входящие": [
    "Incoming",
    "入站"
  ],
  "Исходящие": [
    "Outgoing",
    "出站"
  ],
  "Задержка и jitter": [
    "Latency and jitter",
    "延迟和抖动"
  ],
  "Аудио и видео": [
    "Audio and video",
    "音频和视频"
  ],
  "Аудио вход": [
    "Audio in",
    "音频入站"
  ],
  "Видео вход": [
    "Video in",
    "视频入站"
  ],
  "Аудио выход": [
    "Audio out",
    "音频出站"
  ],
  "Видео выход": [
    "Video out",
    "视频出站"
  ],
  "Потери пакетов за интервал": [
    "Packet loss per interval",
    "每个间隔的丢包"
  ],
  "Потери": [
    "Loss",
    "丢包"
  ],
  "Соединения с замерами": [
    "Connections with measurements",
    "有测量数据的连接"
  ],
  "шт.": [
    "count",
    "个"
  ],
  "Соединения": [
    "Connections",
    "连接"
  ],
  "Подключения в выбранной выборке": [
    "Connections in the selected sample",
    "所选样本中的连接"
  ],
  "Тип": [
    "Type",
    "类型"
  ],
  "Состояние": [
    "State",
    "状态"
  ],
  "Вход / выход, кбит/с": [
    "In / out, kbps",
    "入站 / 出站，千比特/秒"
  ],
  "RTT / jitter, мс": [
    "RTT / jitter, ms",
    "RTT / 抖动，毫秒"
  ],
  "Потери, %": [
    "Loss, %",
    "丢包，%"
  ],
  "Переподключения": [
    "Reconnections",
    "重新连接次数"
  ],
  "Последний замер": [
    "Latest sample",
    "最新测量"
  ],
  "Отключён": [
    "Disconnected",
    "已断开连接"
  ],
  "Нет свежих замеров": [
    "No recent measurements",
    "没有最新测量数据"
  ],
  "Подключён": [
    "Connected",
    "已连接"
  ],
  "Переподключение": [
    "Reconnecting",
    "正在重新连接"
  ],
  "Качество:": [
    "Quality:",
    "质量："
  ],
  "Потоки:": [
    "Streams:",
    "流："
  ],
  "Время с начала соединения:": [
    "Time since connection:",
    "连接持续时间："
  ],
  "мин. Последний замер:": [
    "min. Latest sample:",
    "分钟。最新测量："
  ],
  "В последнем замере нет активных медиапотоков.": [
    "No active media streams in the latest sample.",
    "最新测量中没有活跃媒体流。"
  ],
  "Направление / источник": [
    "Direction / source",
    "方向 / 来源"
  ],
  "Кодек": [
    "Codec",
    "编解码器"
  ],
  "Размер / FPS": [
    "Size / FPS",
    "尺寸 / FPS"
  ],
  "Потери / jitter / RTT": [
    "Loss / jitter / RTT",
    "丢包 / 抖动 / RTT"
  ],
  "Транспорт": [
    "Transport",
    "传输"
  ],
  "Замирания / ограничение": [
    "Freezes / limitation",
    "卡顿 / 限制"
  ],
  "Вход": [
    "In",
    "入站"
  ],
  "Выход": [
    "Out",
    "出站"
  ],
  "мс /": [
    "ms /",
    "毫秒 /"
  ]
};

// Only known UI templates are recognized; participant names, device labels and external errors stay intact.
const workspaceMessageTemplates = [
  "Камера и микрофон найдены по точным названиям. Предпросмотр запускается автоматически; публикация выключена.{outputMessage}",
  "Не удалось восстановить прежний выход звука: {message}",
  "Кодек {codec} не поддерживается браузером гостя.",
  "Не удалось согласовать кодек {codec} с сервером для камеры гостя.",
  "Не удалось восстановить прежний микрофон: {message}",
  "Не удалось восстановить прежнюю камеру: {message}",

  "ON AIR={current}; публикация выключена",
  "Не удалось снять замер: {value0}",
  "Камера и микрофон найдены по точным названиям. Проверяем предпросмотр перед восстановлением эфира.{outputMessage}",
  "Камера и микрофон найдены по точным названиям. Предпросмотр восстановлен; публикация выключена.{outputMessage}",
  "Камера и микрофон найдены по точным названиям. Выберите «Проверить Studio Return», когда будете готовы.{outputMessage}",
  "Не удалось однозначно сопоставить {value0}. Проверьте и выберите устройства вручную; эфир останется выключенным.",
  "Разрешите доступ к камере и микрофону, затем повторите: {message}",
  "Не удалось переключить вывод: {error}",
  "Не удалось выполнить команду студии: {value0}",
  "{value0} логических потоков (модель скрыта браузером)",
  "Не удалось переключить устройство: {message}",
  "Не удалось восстановить устройство: {message}",
  "Проверьте устройства вручную: {value0}.",
  "Подготовлено замеров аудио: {value0}…",
  "Аудиоистория выгружена: {value0} замеров за выбранный период и фильтры.",
  "Выгружена часть истории: {value0} замеров. Достигнут лимит файла; выберите отдельную сессию или более короткий период для полной выгрузки."
] as const;

const workspaceMessagePatterns = workspaceMessageTemplates.map(source => {
  const names: string[] = [];
  let pattern = "", cursor = 0;
  for (const match of source.matchAll(/\{(\w+)\}/g)) {
    pattern += source.slice(cursor, match.index).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([\\s\\S]*?)";
    names.push(match[1]);
    cursor = match.index! + match[0].length;
  }
  pattern += source.slice(cursor).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { source, names, pattern: new RegExp("^" + pattern + "$") };
});

export function translateWorkspaceMessage(t: Translator, message: string): string {
  for (const template of workspaceMessagePatterns) {
    const match = message.match(template.pattern);
    if (!match) continue;
    const params: Record<string, string> = {};
    template.names.forEach((name, index) => {
      const value = match[index + 1];
      // These templates interpolate literal device names or a browser thread count.
      if (template.source.startsWith("Проверьте устройства вручную") || template.source.startsWith("{value0} логических")) params[name] = value;
      else if (template.source.startsWith("Не удалось однозначно сопоставить")) params[name] = value.split(" и ").map(part => t(part)).join(t(" и "));
      else params[name] = t(value);
    });
    return t(template.source, params);
  }
  return t(message);
}
