'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'
import { MessageSquare, Mail, FileText, MessageCircle, Send, Clock, Plus } from 'lucide-react'

type TemplateCategory =
  | 'APPOINTMENT'
  | 'PAYMENT'
  | 'BIRTHDAY'
  | 'PROMOTIONAL'
  | 'FOLLOW_UP'
  | 'LAB_WORK'
  | 'PRESCRIPTION'
  | 'GENERAL'

type TemplateChannel = 'SMS' | 'EMAIL' | 'WHATSAPP' | 'IN_APP'
type SurveyType = 'SATISFACTION' | 'NPS' | 'FEEDBACK' | 'TESTIMONIAL' | 'SERVICE_QUALITY'
type SurveyQuestionType = 'text' | 'rating' | 'multiple_choice' | 'yes_no'

interface CommunicationTemplate {
  id: string
  name: string
  category: TemplateCategory
  channel: TemplateChannel
  subject: string | null
  content: string
  language: string
}

interface CommunicationSurvey {
  id: string
  title: string
  description: string | null
  surveyType: SurveyType
  questions: Array<{ question: string; type: SurveyQuestionType }>
  _count: { responses: number }
}

const emptyTemplateForm = {
  name: '',
  category: 'GENERAL' as TemplateCategory,
  channel: 'EMAIL' as TemplateChannel,
  subject: '',
  content: '',
  language: 'en',
}

export default function CommunicationsPage() {
  const { toast } = useToast()
  const t = useTranslations('communications.center')
  const tc = useTranslations('communications.common')
  const { formatDateTime } = useClinicFormatters()
  const [loading, setLoading] = useState(false)
  const [templates, setTemplates] = useState<CommunicationTemplate[]>([])
  const [surveys, setSurveys] = useState<CommunicationSurvey[]>([])
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [surveysLoading, setSurveysLoading] = useState(false)
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [surveyDialogOpen, setSurveyDialogOpen] = useState(false)
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [savingSurvey, setSavingSurvey] = useState(false)
  const [templateForm, setTemplateForm] = useState(emptyTemplateForm)
  const [surveyForm, setSurveyForm] = useState({
    title: '',
    description: '',
    surveyType: 'SATISFACTION' as SurveyType,
    question: '',
    questionType: 'rating' as SurveyQuestionType,
    options: '',
    isAnonymous: false,
  })

  // SMS State
  const [smsPhone, setSmsPhone] = useState('')
  const [smsMessage, setSmsMessage] = useState('')
  const [smsSendAt, setSmsSendAt] = useState('')

  // Email State
  const [emailTo, setEmailTo] = useState('')
  const [emailSubject, setEmailSubject] = useState('')
  const [emailBody, setEmailBody] = useState('')
  const [emailSendAt, setEmailSendAt] = useState('')

  // The "Send later" field holds a local date and time (datetime-local).
  // Empty means send now; a time that has passed is refused.
  const sendTime = (value: string): { at?: Date; past?: boolean } => {
    if (!value) return {}
    const at = new Date(value)
    return at.getTime() > Date.now() ? { at } : { past: true }
  }
  const pastTimeToast = () =>
    toast({ title: tc('error'), description: t('toast.pastTime'), variant: 'destructive' })

  const loadTemplates = async () => {
    setTemplatesLoading(true)
    try {
      const response = await fetch('/api/communications/templates')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || t('templates.toast.loadError'))
      if (!Array.isArray(data.data)) throw new Error(t('templates.toast.loadError'))
      setTemplates(data.data)
    } catch (error) {
      toast({
        title: tc('error'),
        description: error instanceof Error ? error.message : t('templates.toast.loadError'),
        variant: 'destructive',
      })
    } finally {
      setTemplatesLoading(false)
    }
  }

  const loadSurveys = async () => {
    setSurveysLoading(true)
    try {
      const response = await fetch('/api/communications/surveys')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || t('surveys.toast.loadError'))
      if (!Array.isArray(data.data)) throw new Error(t('surveys.toast.loadError'))
      setSurveys(data.data)
    } catch (error) {
      toast({
        title: tc('error'),
        description: error instanceof Error ? error.message : t('surveys.toast.loadError'),
        variant: 'destructive',
      })
    } finally {
      setSurveysLoading(false)
    }
  }

  const handleCreateTemplate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSavingTemplate(true)
    try {
      const response = await fetch('/api/communications/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...templateForm,
          subject: templateForm.subject || undefined,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        const reasons: string[] = data.validationErrors ?? []
        throw new Error(reasons.join(' ') || data.error || t('templates.toast.createError'))
      }
      toast({ title: tc('success'), description: t('templates.toast.created') })
      setTemplateDialogOpen(false)
      setTemplateForm(emptyTemplateForm)
      await loadTemplates()
    } catch (error) {
      toast({
        title: tc('error'),
        description: error instanceof Error ? error.message : t('templates.toast.createError'),
        variant: 'destructive',
      })
    } finally {
      setSavingTemplate(false)
    }
  }

  const handleCreateSurvey = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      surveyForm.questionType === 'multiple_choice' &&
      surveyForm.options.split(',').filter((option) => option.trim()).length < 2
    ) {
      toast({
        title: tc('error'),
        description: t('surveys.toast.optionsRequired'),
        variant: 'destructive',
      })
      return
    }
    setSavingSurvey(true)
    try {
      const response = await fetch('/api/communications/surveys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: surveyForm.title,
          description: surveyForm.description || undefined,
          surveyType: surveyForm.surveyType,
          isAnonymous: surveyForm.isAnonymous,
          triggerType: 'MANUAL',
          questions: [
            {
              question: surveyForm.question,
              type: surveyForm.questionType,
              required: true,
              ...(surveyForm.questionType === 'multiple_choice' && {
                options: surveyForm.options
                  .split(',')
                  .map((option) => option.trim())
                  .filter(Boolean),
              }),
            },
          ],
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || t('surveys.toast.createError'))
      toast({ title: tc('success'), description: t('surveys.toast.created') })
      setSurveyDialogOpen(false)
      setSurveyForm({
        title: '',
        description: '',
        surveyType: 'SATISFACTION',
        question: '',
        questionType: 'rating',
        options: '',
        isAnonymous: false,
      })
      await loadSurveys()
    } catch (error) {
      toast({
        title: tc('error'),
        description: error instanceof Error ? error.message : t('surveys.toast.createError'),
        variant: 'destructive',
      })
    } finally {
      setSavingSurvey(false)
    }
  }

  const handleSendSMS = async () => {
    if (!smsPhone || !smsMessage) {
      toast({
        title: tc('error'),
        description: t('toast.fillAll'),
        variant: 'destructive',
      })
      return
    }

    const { at, past } = sendTime(smsSendAt)
    if (past) return pastTimeToast()

    setLoading(true)
    try {
      const response = await fetch('/api/communications/sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: smsPhone,
          message: smsMessage,
          ...(at && { scheduledFor: at.toISOString() }),
        }),
      })

      const data = await response.json()

      if (response.ok) {
        toast({
          title: tc('success'),
          description: at
            ? t('toast.smsScheduled', { time: formatDateTime(at) })
            : t('toast.smsSuccess'),
        })
        setSmsPhone('')
        setSmsMessage('')
        setSmsSendAt('')
      } else {
        throw new Error(data.error || t('toast.smsError'))
      }
    } catch (error: any) {
      toast({
        title: tc('error'),
        description: error.message,
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleSendEmail = async () => {
    if (!emailTo || !emailSubject || !emailBody) {
      toast({
        title: tc('error'),
        description: t('toast.fillAll'),
        variant: 'destructive',
      })
      return
    }

    const { at, past } = sendTime(emailSendAt)
    if (past) return pastTimeToast()

    setLoading(true)
    try {
      const response = await fetch('/api/communications/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: emailTo,
          subject: emailSubject,
          body: emailBody,
          ...(at && { scheduledFor: at.toISOString() }),
        }),
      })

      const data = await response.json()

      if (response.ok) {
        toast({
          title: tc('success'),
          description: at
            ? t('toast.emailScheduled', { time: formatDateTime(at) })
            : t('toast.emailSuccess'),
        })
        setEmailTo('')
        setEmailSubject('')
        setEmailBody('')
        setEmailSendAt('')
      } else {
        throw new Error(data.error || t('toast.emailError'))
      }
    } catch (error: any) {
      toast({
        title: tc('error'),
        description: error.message,
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="container mx-auto p-6">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('subtitle')}</p>
      </div>

      <Tabs
        defaultValue="sms"
        className="w-full"
        onValueChange={(value) => {
          if (value === 'templates') void loadTemplates()
          if (value === 'surveys') void loadSurveys()
        }}
      >
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="sms">
            <MessageSquare className="w-4 h-4 mr-2" />
            {t('tabs.sms')}
          </TabsTrigger>
          <TabsTrigger value="email">
            <Mail className="w-4 h-4 mr-2" />
            {t('tabs.email')}
          </TabsTrigger>
          <TabsTrigger value="templates">
            <FileText className="w-4 h-4 mr-2" />
            {t('tabs.templates')}
          </TabsTrigger>
          <TabsTrigger value="surveys">
            <MessageCircle className="w-4 h-4 mr-2" />
            {t('tabs.surveys')}
          </TabsTrigger>
        </TabsList>

        {/* SMS Tab */}
        <TabsContent value="sms">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>{t('sms.sendTitle')}</CardTitle>
                <CardDescription>{t('sms.sendDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <Label htmlFor="sms-phone">{t('sms.phoneLabel')}</Label>
                  <Input
                    id="sms-phone"
                    placeholder={t('sms.phonePlaceholder')}
                    value={smsPhone}
                    onChange={(e) => setSmsPhone(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="sms-message">{t('sms.messageLabel')}</Label>
                  <Textarea
                    id="sms-message"
                    placeholder={t('sms.messagePlaceholder')}
                    rows={5}
                    maxLength={500}
                    value={smsMessage}
                    onChange={(e) => setSmsMessage(e.target.value)}
                  />
                  <p className="text-sm text-muted-foreground mt-1">
                    {t('sms.charCount', { count: smsMessage.length })}
                  </p>
                </div>

                <div>
                  <Label htmlFor="sms-send-at">{t('sms.sendLaterLabel')}</Label>
                  <Input
                    id="sms-send-at"
                    type="datetime-local"
                    value={smsSendAt}
                    onChange={(e) => setSmsSendAt(e.target.value)}
                    aria-describedby="sms-send-at-hint"
                  />
                  <p id="sms-send-at-hint" className="text-sm text-muted-foreground mt-1">
                    {t('sms.sendLaterHint')}
                  </p>
                </div>

                <Button onClick={handleSendSMS} disabled={loading} className="w-full">
                  {smsSendAt ? (
                    <Clock className="w-4 h-4 mr-2" />
                  ) : (
                    <Send className="w-4 h-4 mr-2" />
                  )}
                  {smsSendAt ? t('sms.schedule') : t('sms.send')}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t('sms.historyTitle')}</CardTitle>
                <CardDescription>{t('sms.historyDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{t('sms.historyPlaceholder')}</p>
                {/* SMS history table/list will go here */}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Email Tab */}
        <TabsContent value="email">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>{t('email.sendTitle')}</CardTitle>
                <CardDescription>{t('email.sendDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <Label htmlFor="email-to">{t('email.toLabel')}</Label>
                  <Input
                    id="email-to"
                    type="email"
                    placeholder={t('email.toPlaceholder')}
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="email-subject">{t('email.subjectLabel')}</Label>
                  <Input
                    id="email-subject"
                    placeholder={t('email.subjectPlaceholder')}
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="email-body">{t('email.messageLabel')}</Label>
                  <Textarea
                    id="email-body"
                    placeholder={t('email.messagePlaceholder')}
                    rows={8}
                    value={emailBody}
                    onChange={(e) => setEmailBody(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="email-send-at">{t('email.sendLaterLabel')}</Label>
                  <Input
                    id="email-send-at"
                    type="datetime-local"
                    value={emailSendAt}
                    onChange={(e) => setEmailSendAt(e.target.value)}
                    aria-describedby="email-send-at-hint"
                  />
                  <p id="email-send-at-hint" className="text-sm text-muted-foreground mt-1">
                    {t('email.sendLaterHint')}
                  </p>
                </div>

                <Button onClick={handleSendEmail} disabled={loading} className="w-full">
                  {emailSendAt ? (
                    <Clock className="w-4 h-4 mr-2" />
                  ) : (
                    <Send className="w-4 h-4 mr-2" />
                  )}
                  {emailSendAt ? t('email.schedule') : t('email.send')}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{t('email.historyTitle')}</CardTitle>
                <CardDescription>{t('email.historyDescription')}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{t('email.historyPlaceholder')}</p>
                {/* Email history table/list will go here */}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Templates Tab */}
        <TabsContent value="templates">
          <Card>
            <CardHeader>
              <CardTitle>{t('templates.title')}</CardTitle>
              <CardDescription>{t('templates.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="font-semibold">{t('templates.availableTitle')}</h3>
                    <p className="text-sm text-muted-foreground">
                      {t('templates.availableDescription')}
                    </p>
                  </div>
                  <Button onClick={() => setTemplateDialogOpen(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t('templates.create')}
                  </Button>
                </div>

                <div className="border rounded-lg p-4">
                  {templatesLoading ? (
                    <p className="text-sm text-muted-foreground">{t('templates.loading')}</p>
                  ) : templates.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('templates.empty')}</p>
                  ) : (
                    <div className="space-y-3">
                      {templates.map((template) => (
                        <div key={template.id} className="rounded-md border p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-medium">{template.name}</h4>
                            <span className="text-sm text-muted-foreground">
                              {t(`templates.categories.${template.category}`)} ·{' '}
                              {t(`templates.channels.${template.channel}`)}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                            {template.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Surveys Tab */}
        <TabsContent value="surveys">
          <Card>
            <CardHeader>
              <CardTitle>{t('surveys.title')}</CardTitle>
              <CardDescription>{t('surveys.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="font-semibold">{t('surveys.activeTitle')}</h3>
                    <p className="text-sm text-muted-foreground">
                      {t('surveys.activeDescription')}
                    </p>
                  </div>
                  <Button onClick={() => setSurveyDialogOpen(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t('surveys.create')}
                  </Button>
                </div>

                <div className="border rounded-lg p-4">
                  {surveysLoading ? (
                    <p className="text-sm text-muted-foreground">{t('surveys.loading')}</p>
                  ) : surveys.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('surveys.empty')}</p>
                  ) : (
                    <div className="space-y-3">
                      {surveys.map((survey) => (
                        <div key={survey.id} className="rounded-md border p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="font-medium">{survey.title}</h4>
                            <span className="text-sm text-muted-foreground">
                              {t(`surveys.types.${survey.surveyType}`)}
                            </span>
                          </div>
                          {survey.description && (
                            <p className="mt-1 text-sm text-muted-foreground">
                              {survey.description}
                            </p>
                          )}
                          <p className="mt-2 text-sm">
                            {t('surveys.questionCount', { count: survey.questions.length })} ·{' '}
                            {t('surveys.responseCount', { count: survey._count.responses })}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('templates.formTitle')}</DialogTitle>
            <DialogDescription>{t('templates.description')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateTemplate} className="space-y-4">
            <div>
              <Label htmlFor="template-name">{t('templates.fields.name')}</Label>
              <Input
                id="template-name"
                required
                value={templateForm.name}
                onChange={(event) => setTemplateForm({ ...templateForm, name: event.target.value })}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label>{t('templates.fields.category')}</Label>
                <Select
                  value={templateForm.category}
                  onValueChange={(category: TemplateCategory) =>
                    setTemplateForm({ ...templateForm, category })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(
                      [
                        'APPOINTMENT',
                        'PAYMENT',
                        'BIRTHDAY',
                        'PROMOTIONAL',
                        'FOLLOW_UP',
                        'LAB_WORK',
                        'PRESCRIPTION',
                        'GENERAL',
                      ] as const
                    ).map((category) => (
                      <SelectItem key={category} value={category}>
                        {t(`templates.categories.${category}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>{t('templates.fields.channel')}</Label>
                <Select
                  value={templateForm.channel}
                  onValueChange={(channel: TemplateChannel) =>
                    setTemplateForm({ ...templateForm, channel })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['SMS', 'EMAIL', 'WHATSAPP', 'IN_APP'] as const).map((channel) => (
                      <SelectItem key={channel} value={channel}>
                        {t(`templates.channels.${channel}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="template-subject">{t('templates.fields.subject')}</Label>
              <Input
                id="template-subject"
                value={templateForm.subject}
                onChange={(event) =>
                  setTemplateForm({ ...templateForm, subject: event.target.value })
                }
              />
            </div>
            <div>
              <Label htmlFor="template-content">{t('templates.fields.content')}</Label>
              <Textarea
                id="template-content"
                required
                rows={5}
                value={templateForm.content}
                onChange={(event) =>
                  setTemplateForm({ ...templateForm, content: event.target.value })
                }
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>
                {t('templates.cancel')}
              </Button>
              <Button type="submit" disabled={savingTemplate}>
                {savingTemplate ? t('templates.saving') : t('templates.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={surveyDialogOpen} onOpenChange={setSurveyDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('surveys.formTitle')}</DialogTitle>
            <DialogDescription>{t('surveys.description')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSurvey} className="space-y-4">
            <div>
              <Label htmlFor="survey-title">{t('surveys.fields.title')}</Label>
              <Input
                id="survey-title"
                required
                value={surveyForm.title}
                onChange={(event) => setSurveyForm({ ...surveyForm, title: event.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="survey-description">{t('surveys.fields.description')}</Label>
              <Textarea
                id="survey-description"
                rows={2}
                value={surveyForm.description}
                onChange={(event) =>
                  setSurveyForm({ ...surveyForm, description: event.target.value })
                }
              />
            </div>
            <div>
              <Label>{t('surveys.fields.surveyType')}</Label>
              <Select
                value={surveyForm.surveyType}
                onValueChange={(surveyType: SurveyType) =>
                  setSurveyForm({ ...surveyForm, surveyType })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    ['SATISFACTION', 'NPS', 'FEEDBACK', 'TESTIMONIAL', 'SERVICE_QUALITY'] as const
                  ).map((surveyType) => (
                    <SelectItem key={surveyType} value={surveyType}>
                      {t(`surveys.types.${surveyType}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="survey-question">{t('surveys.fields.question')}</Label>
              <Input
                id="survey-question"
                required
                value={surveyForm.question}
                onChange={(event) => setSurveyForm({ ...surveyForm, question: event.target.value })}
              />
            </div>
            <div>
              <Label>{t('surveys.fields.questionType')}</Label>
              <Select
                value={surveyForm.questionType}
                onValueChange={(questionType: SurveyQuestionType) =>
                  setSurveyForm({ ...surveyForm, questionType })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(['text', 'rating', 'multiple_choice', 'yes_no'] as const).map(
                    (questionType) => (
                      <SelectItem key={questionType} value={questionType}>
                        {t(`surveys.questionTypes.${questionType}`)}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>
            {surveyForm.questionType === 'multiple_choice' && (
              <div>
                <Label htmlFor="survey-options">{t('surveys.fields.options')}</Label>
                <Input
                  id="survey-options"
                  required
                  placeholder={t('surveys.fields.optionsPlaceholder')}
                  value={surveyForm.options}
                  onChange={(event) =>
                    setSurveyForm({ ...surveyForm, options: event.target.value })
                  }
                />
              </div>
            )}
            <div className="flex items-center gap-2">
              <Checkbox
                id="survey-anonymous"
                checked={surveyForm.isAnonymous}
                onCheckedChange={(checked) =>
                  setSurveyForm({ ...surveyForm, isAnonymous: checked === true })
                }
              />
              <Label htmlFor="survey-anonymous">{t('surveys.fields.anonymous')}</Label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSurveyDialogOpen(false)}>
                {t('surveys.cancel')}
              </Button>
              <Button type="submit" disabled={savingSurvey}>
                {savingSurvey ? t('surveys.saving') : t('surveys.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
